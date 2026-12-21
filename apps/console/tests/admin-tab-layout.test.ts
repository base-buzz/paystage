import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

// Every tab module reaches `server-only` through the Supabase helper. No test here opens a socket.
vi.mock("server-only", () => ({}));

import { MoneyView } from "@/components/admin/tabs/MoneyTab";
import { TrafficView } from "@/components/admin/tabs/TrafficTab";
import { SpendView } from "@/components/admin/tabs/SpendTab";
import { PropertiesView } from "@/components/admin/tabs/PropertiesTab";
import { MachineView } from "@/components/admin/tabs/MachineTab";
import { MarketView } from "@/components/admin/tabs/MarketTab";
import { QueueView } from "@/components/admin/tabs/QueueTab";
import { ResearchView } from "@/components/admin/tabs/ResearchTab";
import { NowView } from "@/components/admin/NowTab";
import { CELL_MAX, ENUMS, clipCell } from "@/components/admin/tabs/parts";
import { buildMarket } from "@/lib/admin-market";
import { summariseMoney, type MoneyData } from "@/lib/admin-money";
import { buildResearch, type ResearchData } from "@/lib/admin-research";
import { summariseSpend } from "@/lib/admin-spend";
import { NPM_PACKAGES, summariseDownloads } from "@/lib/admin-traffic";
import type { MachineData } from "@/lib/admin-machine";
import type { QueueData } from "@/lib/admin-queue";
import type { OverviewPayload } from "@/lib/admin-overview";
import { fixtureMachine, fixtureOverview, fixtureProspects, fixturePropertyPerformance, fixtureQueue, fixtureResearchSeeds, fixtureSpend, fixtureTraffic } from "@/lib/admin-fixtures";
import type { ProspectStats } from "@/lib/prospects-query";
import type { PropertyPerformanceData } from "@/lib/property-performance";

/**
 * #1222's four rules, pinned against the rendered markup rather than the source:
 *
 *  1. one absence, one banner — per tab;
 *  2. no table cell holds more than 40 characters;
 *  3. an enum cell is a chip, and an unknown value renders `unknown` with the raw value in `title`;
 *  4. panels are two-up at ≥1200px and one-up below.
 */

const NOW = Date.parse("2026-12-14T09:00:00.000Z");

function render(element: React.ReactElement): string {
  return renderToStaticMarkup(element);
}

function count(markup: string, pattern: RegExp): number {
  return (markup.match(pattern) ?? []).length;
}

const queueWith = (overrides: Partial<QueueData>): QueueData => ({ ...fixtureQueue(), ...overrides });
const queueMissing: QueueData = queueWith({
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

const machineMissing: MachineData = {
  ...fixtureMachine(),
  ci: { state: "rate_limited", token: false, note: "the unauthenticated GitHub allowance is exhausted" },
  deploy: { console: null, absent: "no deploy ledger is reachable from the Worker" },
  canary: { version: null, publishedAt: null, state: "unreachable" },
  scheduler: { state: "not_configured", newestHour: null, generatedAt: null, sessionCount: null },
  oldestClaim: { state: "not_configured", asOf: null, claimed: null, live: null, stale: null, cap: null, oldestMinutes: null },
  telemetryManager: { state: "not_configured", snapshot: null },
};

const researchMissing: ResearchData = buildResearch({ state: "no_service_key" }, "7d", NOW);
const moneyMissing: MoneyData = summariseMoney(
  { state: "no_service_key", n: null, asOf: null, settlements: [], truncated: false, payersMissing: null },
  "7d",
  NOW,
);
const moneyEmpty: MoneyData = summariseMoney(
  { state: "ok", n: 0, asOf: null, settlements: [], truncated: false, payersMissing: 0 },
  "7d",
  NOW,
);

const overviewMissing: OverviewPayload = {
  window: "7d",
  generated_at: new Date(NOW).toISOString(),
  fire: {
    status: "unknown",
    reasons: ["the loop API is not configured on this deployment (LOOP_API_URL / LOOP_API_TOKEN are unset)"],
    attention: [
      {
        key: "config_missing:loop_api",
        class: "config_missing",
        message: "the loop API is not configured on this deployment (LOOP_API_URL / LOOP_API_TOKEN are unset)",
      },
    ],
  },
  kpis: fixtureOverview().kpis.map((kpi) => ({
    ...kpi,
    value: null,
    delta_pct: null,
    computed_at: null,
    n: null,
    note: kpi.key === "loop_closures" ? "loop API not configured" : "the events source needs a service key",
  })),
  zero_states: [],
};
const prospectsMissing: ProspectStats = {
  total: 0,
  asOf: null,
  byCategory: [],
  byRegion: [],
  byVerdict: [],
  byEase: [],
  byMonetise: [],
  demandBuckets: [],
};

const FULL_VIEWS = [
  ["now", () => render(createElement(NowView, { overview: fixtureOverview(), stats: fixtureProspects() }))],
  ["machine", () => render(createElement(MachineView, { data: fixtureMachine() }))],
  ["queue", () => render(createElement(QueueView, { data: fixtureQueue() }))],
  ["research", () => render(createElement(ResearchView, { data: buildResearch({ state: "ok", seeds: fixtureResearchSeeds() }, "7d", NOW) }))],
  ["market", () => render(createElement(MarketView, { data: buildMarket(NOW) }))],
  ["traffic", () => render(createElement(TrafficView, { data: fixtureTraffic() }))],
  ["money", () => render(createElement(MoneyView, { data: fixtureMoneyForTest() }))],
  ["spend", () => render(createElement(SpendView, { data: fixtureSpend() }))],
  ["properties", () => render(createElement(PropertiesView, { data: fixturePropertyPerformance() }))],
] as const;

function fixtureMoneyForTest(): MoneyData {
  return summariseMoney(
    {
      state: "ok",
      n: 3,
      asOf: "2026-12-14T08:55:00.000Z",
      settlements: [
        {
          ts: "2026-12-14T06:12:00.000Z",
          amountUsdc: 0.002,
          payer: "0x9f8e7d6c5b4a39281706f5e4d3c2b1a098765432",
          network: "eip155:8453",
          txHash: "0xabcdef1234567890abcdef1234567890abcdef1234567890abcdef1234567890",
          source: "our-probe",
        },
        {
          ts: "2026-12-14T05:44:00.000Z",
          amountUsdc: 0.018,
          payer: null,
          network: "eip155:84532",
          txHash: null,
          source: "unknown-agent",
        },
        {
          ts: "2026-12-14T05:02:00.000Z",
          amountUsdc: 0.4,
          payer: "0x1111111111111111111111111111111111111111",
          network: "eip155:8453",
          txHash: "0xdef",
          source: "partner-bot",
        },
      ],
      truncated: false,
      payersMissing: 1,
    },
    "7d",
    NOW,
  );
}

describe("one absence, one banner — per tab", () => {
  it("now: unread KPIs collapse by source, and the prospects table is its own banner", () => {
    const markup = render(createElement(NowView, { overview: overviewMissing, stats: prospectsMissing }));
    // Three sources: the event KPIs, the loop KPI, and the prospects table.
    expect(count(markup, /data-absence-banner=/g)).toBe(3);
    expect(count(markup, /data-panel=/g)).toBe(0);
    expect(count(markup, /data-kpi=/g)).toBe(0);
    // The loop KPI's own note names the missing configuration once; the fire banner does not repeat it.
    expect(count(markup, /loop API not configured/gi)).toBe(1);
    expect(count(markup, /LOOP_API_URL/g)).toBe(0);
    expect(markup).not.toContain("data-figure");
  });

  it("machine: five missing sources are five banners, and the committed merge snapshot does not repeat a sentence", () => {
    const markup = render(createElement(MachineView, { data: machineMissing }));
    expect(count(markup, /data-absence-banner=/g)).toBe(5);
    expect(count(markup, /LOOP_API_URL/g)).toBe(1);
    expect(count(markup, /allowance is exhausted/g)).toBe(1);
    // The merge-health snapshot is committed, so it still renders; the live oldest-claim panel waits for the loop.
    const panels = markup.split(/<section\b/).slice(1).filter((panel) => panel.includes("data-panel="));
    expect(panels).toHaveLength(2);
    for (const panel of panels) {
      expect(panel).toMatch(/data-panel="machine-(?:merge-health|sole-blockers)"/);
      expect(panel).not.toContain("LOOP_API_URL");
      expect(panel).not.toContain("allowance is exhausted");
    }
  });

  it("queue: the loop API sentence appears once, not in three cards", () => {
    const markup = render(createElement(QueueView, { data: queueMissing }));
    expect(count(markup, /data-absence-banner=/g)).toBe(2);
    expect(count(markup, /data-panel=/g)).toBe(0);
    expect(count(markup, /LOOP_API_URL/g)).toBe(1);
    expect(count(markup, /needs a service key/g)).toBe(1);
    expect(count(markup, /data-absence=/g)).toBe(0);
  });

  it("research: one unread source is one banner, not five empty charts", () => {
    const markup = render(createElement(ResearchView, { data: researchMissing }));
    expect(count(markup, /data-absence-banner=/g)).toBe(1);
    expect(count(markup, /data-panel=/g)).toBe(0);
    expect(count(markup, /data-figure/g)).toBe(0);
  });

  it("research: an empty window collapses the three windowed panels into one measured zero", () => {
    const data = buildResearch({ state: "ok", seeds: fixtureResearchSeeds() }, "24h", NOW);
    const markup = render(createElement(ResearchView, { data }));
    expect(count(markup, /data-panel=/g)).toBe(3);
    expect(markup).toContain('data-panel="research-window-empty"');
    expect(markup).not.toContain('data-panel="research-opened"');
    expect(markup).not.toContain('data-panel="research-closed"');
    expect(markup).not.toContain('data-panel="research-conversion"');
    expect(count(markup, /a measured zero for this window/g)).toBe(1);
  });

  it("market: every panel states a distinct meaning, and no absence sentence is repeated", () => {
    const markup = render(createElement(MarketView, { data: buildMarket(NOW) }));
    expect(count(markup, /data-absence-banner=/g)).toBe(0);
    const panels = markup.split(/<section\b/).slice(1);
    const meanings = panels
      .map((panel) => /data-panel-meaning="true">(.*?)<\/p>/.exec(panel)?.[1] ?? "")
      .filter(Boolean);
    expect(meanings.length).toBe(5);
    expect(new Set(meanings).size).toBe(5);
    for (const meaning of meanings) expect(meaning.length).toBeGreaterThan(10);
  });

  it("money: an unread table is one banner and an empty window is one sentence, never five", () => {
    const unread = render(createElement(MoneyView, { data: moneyMissing }));
    expect(count(unread, /data-absence-banner=/g)).toBe(1);
    expect(count(unread, /data-panel=/g)).toBe(0);

    const empty = render(createElement(MoneyView, { data: moneyEmpty }));
    expect(count(empty, /data-empty-tab=/g)).toBe(1);
    expect(count(empty, /data-panel=/g)).toBe(0);
    expect(count(empty, /0 settlements in this window/g)).toBe(1);
  });

  it("traffic: an unread events source and an unavailable npm read are two banners, not cards", () => {
    const traffic = fixtureTraffic();
    const missing = {
      ...traffic,
      read: { state: "no_service_key" as const, n: null, asOf: null, truncated: false },
      total: null,
      externalCalls: null,
      externalPayers: null,
      channels: null,
      downloads: summariseDownloads(
        NPM_PACKAGES.map((name) => ({ name, state: "unreachable" as const, rawWeek: null })),
        new Date(NOW).toISOString(),
      ),
    };
    const markup = render(createElement(TrafficView, { data: missing }));
    expect(count(markup, /data-absence-banner=/g)).toBe(2);
    expect(count(markup, /data-panel=/g)).toBe(0);
    expect(count(markup, /needs a service key/g)).toBe(1);
    expect(count(markup, /package download reads failed/g)).toBe(1);
    expect(markup).not.toContain('data-value="0"');
  });

  it("spend: an unread ledger is one banner and an empty ledger is one sentence, never four cards", () => {
    const unread = render(
      createElement(SpendView, {
        data: summariseSpend({ state: "no_service_key", n: null, asOf: null, rows: [], truncated: false }, NOW),
      }),
    );
    expect(count(unread, /data-absence-banner=/g)).toBe(1);
    expect(count(unread, /data-panel=/g)).toBe(0);
    expect(count(unread, /needs a service key/g)).toBe(1);

    const empty = render(
      createElement(SpendView, {
        data: summariseSpend({ state: "ok", n: 0, asOf: null, rows: [], truncated: false }, NOW),
      }),
    );
    expect(count(empty, /data-empty-tab=/g)).toBe(1);
    expect(count(empty, /data-panel=/g)).toBe(0);
    expect(count(empty, /No spend recorded/g)).toBe(1);
  });

  it("properties: one failed source is one banner naming every table it leaves unmeasured", () => {
    vi.stubEnv("ADMIN_FIXTURES_MISSING", "supabase");
    let data: PropertyPerformanceData;
    try {
      data = fixturePropertyPerformance();
    } finally {
      vi.unstubAllEnvs();
    }
    const markup = render(createElement(PropertiesView, { data }));
    expect(count(markup, /data-absence-banner=/g)).toBe(1);
    expect(count(markup, /the source needs a service key the Worker does not have/g)).toBe(1);
    expect(markup).toContain("Supabase · ");
    expect(markup).toContain("faucet_drips");
    expect(markup).toContain("vouchguard_passes");
    expect(markup).toContain("mint_requests");
    expect(count(markup, /data-panel=/g)).toBe(1);
    // Only the committed-sweep row still has a measured number; no absent field becomes a zero.
    expect(markup).toContain('data-property="402board.com"');
    expect(markup).not.toContain('data-value="0"');
  });
});

describe("no table cell holds more than 40 characters", () => {
  const strip = (html: string): string =>
    html
      .replace(/<[^>]+>/g, "")
      .replace(/&amp;/g, "&")
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/&quot;/g, '"')
      .replace(/&#x27;/g, "'")
      .replace(/&nbsp;/g, " ")
      .replace(/\s+/g, " ")
      .trim();

  for (const [name, renderView] of FULL_VIEWS) {
    it(`${name}: every th/td text is ≤ ${CELL_MAX} characters`, () => {
      const markup = renderView();
      const cells = [...markup.matchAll(/<t[dh]\b[^>]*>([\s\S]*?)<\/t[dh]>/g)].map((match) => strip(match[1]));
      // The Now tab is card-only and a single-source tab with no rows is one sentence; both are valid.
      if (!markup.includes("<table")) expect(cells).toHaveLength(0);
      for (const cell of cells) {
        expect(Array.from(cell).length, `${name} cell: ${cell}`).toBeLessThanOrEqual(CELL_MAX);
      }
    });
  }

  it("a clipped cell carries the full value in title", () => {
    const markup = render(createElement(QueueView, { data: fixtureQueue() }));
    const clipped = [...markup.matchAll(/<td\b([^>]*data-clipped="true"[^>]*)>/g)];
    expect(clipped.length).toBeGreaterThan(0);
    for (const match of clipped) expect(match[1]).toContain("title=");
  });

  it("clipCell never cuts a word in half when a word boundary exists inside the limit", () => {
    const { text, clipped, full } = clipCell("the loop API is not configured on this deployment");
    expect(clipped).toBe(true);
    expect(full).toContain("deployment");
    expect(Array.from(text).length).toBeLessThanOrEqual(CELL_MAX);
    expect(text.endsWith("…")).toBe(true);
    expect(text.slice(0, -1).endsWith(" ")).toBe(false);
    expect("the loop API is not configured on this deployment".startsWith(text.slice(0, -1))).toBe(true);
  });
});

describe("an enum cell is a chip, and an unknown value is named unknown", () => {
  it("the queue's gate column holds chips, including the prose gate as unknown", () => {
    const markup = render(createElement(QueueView, { data: fixtureQueue() }));
    const enumCells = [...markup.matchAll(/<span class="admin-chip" data-enum="([a-z]+)" data-enum-value="([^"]*)" title="([^"]*)"/g)];
    expect(enumCells.length).toBeGreaterThan(0);
    for (const [, kind, value] of enumCells) {
      const allowed = [...ENUMS[kind as keyof typeof ENUMS], "unknown"];
      expect(allowed, `${kind}=${value}`).toContain(value);
    }
    const gates = enumCells.filter(([, kind]) => kind === "gate").map((match) => match[2]);
    expect(gates).toContain("money");
    expect(gates).toContain("unknown");
    const prose = enumCells.find(([, kind, value]) => kind === "gate" && value === "unknown");
    expect(decodeURIComponent(prose?.[3] ?? "")).toContain("lobehub.com/publish-mcp");
  });

  it("machine conclusions, research statuses and money sources are chips too", () => {
    const machine = render(createElement(MachineView, { data: fixtureMachine() }));
    expect(machine).toMatch(/data-enum="status" data-enum-value="success"/);
    const research = render(
      createElement(ResearchView, { data: buildResearch({ state: "ok", seeds: fixtureResearchSeeds() }, "7d", NOW) }),
    );
    expect(research).toMatch(/data-enum="status" data-enum-value="answered"/);
    const money = render(createElement(MoneyView, { data: fixtureMoneyForTest() }));
    expect(money).toMatch(/data-enum="source" data-enum-value="our-probe"/);
    expect(money).toMatch(/data-enum="source" data-enum-value="unknown-agent"/);
  });

  it("a known enum's chip text is the enum value, never the raw prose", () => {
    const markup = render(createElement(QueueView, { data: fixtureQueue() }));
    for (const match of markup.matchAll(/data-enum="([a-z]+)" data-enum-value="([^"]*)"/g)) {
      expect(match[2]).not.toContain(" ");
    }
  });
});

describe("panels are two-up at ≥1200px and one-up below", () => {
  const css = readFileSync(new URL("../src/app/globals.css", import.meta.url), "utf8");

  it("the base panel grid is one column", () => {
    expect(css).toMatch(/\.admin-panel-grid\s*\{[^}]*grid-template-columns:\s*minmax\(0,\s*1fr\)/s);
  });

  it("the 1200px breakpoint is the only rule that makes it two columns", () => {
    expect(css).toMatch(
      /@media \(min-width: 1200px\) \{\s*\.admin-panel-grid\s*\{[^}]*grid-template-columns:\s*repeat\(2,\s*minmax\(0,\s*1fr\)\)/s,
    );
    const twoColumnRules = [...css.matchAll(/\.admin-panel-grid\s*\{[^}]*grid-template-columns:\s*repeat\(2,/gs)];
    expect(twoColumnRules).toHaveLength(1);
  });

  it("every full tab renders its panels inside that grid", () => {
    expect(render(createElement(QueueView, { data: fixtureQueue() }))).toContain('class="admin-panel-grid"');
    expect(render(createElement(MachineView, { data: fixtureMachine() }))).toContain('class="admin-panel-grid"');
    expect(render(createElement(MarketView, { data: buildMarket(NOW) }))).toContain('class="admin-panel-grid"');
    expect(render(createElement(MoneyView, { data: fixtureMoneyForTest() }))).toContain('class="admin-panel-grid"');
    expect(render(createElement(TrafficView, { data: fixtureTraffic() }))).toContain('class="admin-panel-grid"');
    expect(render(createElement(NowView, { overview: fixtureOverview(), stats: fixtureProspects() }))).toContain(
      'class="admin-panel-grid"',
    );
    expect(render(createElement(PropertiesView, { data: fixturePropertyPerformance() }))).toContain('class="admin-panel-grid"');
  });
});

describe("every card carries a title, a one-line meaning and its as-of/window/n", () => {
  for (const [name, renderView] of FULL_VIEWS) {
    it(`${name}: each data-panel has h2 + data-panel-meaning + data-panel-meta`, () => {
      const markup = renderView();
      const panels = [
        ...markup.matchAll(/<(?:section|article)\b[^>]*\bdata-panel="[^"]*"[^>]*>([\s\S]*?)<\/(?:section|article)>/g),
      ].map((match) => match[0]);
      expect(panels.length).toBeGreaterThan(0);
      for (const panel of panels) {
        expect(panel, `${name} panel without a title`).toMatch(/<h2\b|class="admin-label"/);
        expect(panel, `${name} panel without a meaning`).toContain('data-panel-meaning="true"');
        expect(panel, `${name} panel without meta`).toContain('data-panel-meta="true"');
      }
    });
  }
});

describe("the ATTENTION → response card (#1848)", () => {
  it("links the row the responder filed, with its state, beside the classified reason", () => {
    const overview: OverviewPayload = {
      ...fixtureOverview(),
      fire: {
        status: "attention",
        reasons: ["quiet.example has had no event for over 24h (had 8 calls in the prior 7 days)"],
        attention: [
          {
            key: "true_quiet:quiet.example",
            class: "true_quiet",
            surface: "quiet.example",
            calls_7d: 8,
            message: "quiet.example has had no event for over 24h (had 8 calls in the prior 7 days)",
          },
        ],
      },
    };
    const markup = render(
      createElement(NowView, {
        overview,
        stats: fixtureProspects(),
        attention: [
          {
            key: "true_quiet:quiet.example",
            class: "true_quiet",
            action: "row",
            surface: "quiet.example",
            summary: "Surface quiet.example quiet: last event >24h (8 calls in 7d)",
            row_id: 1911,
            row_state: "open",
            job: null,
            job_ok: null,
            error: null,
            recorded_at: new Date(NOW).toISOString(),
            status: "filed",
          },
        ],
      }),
    );
    expect(markup).toContain("ATTENTION → response");
    expect(markup).toContain("true quiet");
    expect(markup).toContain('href="/backlog#n1911"');
    expect(markup).toContain("row #1911");
    expect(markup).toContain("open");
  });
});
