import "server-only";

import { seriesBuckets, type OverviewPayload, type OverviewWindow } from "@/lib/admin-overview";
import { buildMarket } from "@/lib/admin-market";
import { emptyPaidCallsRead, summariseMoney, type Settlement } from "@/lib/admin-money";
import { buildResearch } from "@/lib/admin-research";
import type { MachineData } from "@/lib/admin-machine";
import type { QueueData } from "@/lib/admin-queue";
import { emptyAdminDaily, summariseAdminDaily, type AdminDailyData, type AdminDailyRow } from "@/lib/admin-daily";
import type { ProspectStats } from "@/lib/prospects-query";
import {
  REFERRAL_ABSENCE_MESSAGE,
  REFERRAL_SOURCE_LABEL,
  REFERRAL_WINDOW_DAYS,
  type ReferralMatrixState,
} from "@/lib/referral-matrix";
import type { Seed } from "@/lib/seeds";
import { summariseSpend, type SpendRow } from "@/lib/admin-spend";
import {
  NPM_PACKAGES,
  summariseDownloads,
  summariseTraffic,
  type DailyDownloadPoint,
  type TrafficEventRow,
  type TrafficEver,
  type TrafficRead,
  type VersionClassCounts,
} from "@/lib/admin-traffic";
import {
  assemblePropertyPerformance,
  boardRow,
  intel402Row,
  mint402Row,
  paystageRow,
  pumpRow,
  vouchguardRow,
  type PropertyPerformanceData,
  type RowsRead,
} from "@/lib/property-performance";

/**
 * Fixture mode: render the seven tabs against fixed data so they can be screenshotted without a wallet.
 *
 * The panels sit behind a wallet sign-in, so the only way to look at them is to render them against a
 * known dataset. This module is that dataset. It is **development-only twice over**:
 *
 *   - `NODE_ENV !== "production"` — a production build refuses the flag, so a deploy cannot expose it;
 *   - `ADMIN_FIXTURES === "1"` — off unless a developer asks for it.
 *
 * It does not weaken the signed-out property: with the flag unset (every deploy) `sessionOk()` is the
 * wallet check and no reader runs. The flag only ever *adds* a signed-in frame for a local server.
 *
 * `ADMIN_FIXTURES_MISSING=loop,backlog,supabase` renders named sources as absent, which is how the
 * absence-collapsing rule is looked at instead of assumed. The values are deliberately awkward — long
 * row titles, a gate cell holding a URL-bearing reason, hex hashes — because those are the shapes that
 * overflowed on the real page.
 */

const NOW = Date.parse("2026-12-14T09:00:00.000Z");

/** The tab is in fixture mode only when a development server asks for it. */
export function adminFixtureMode(): boolean {
  return process.env.NODE_ENV !== "production" && process.env.ADMIN_FIXTURES === "1";
}

function missingSources(): Set<string> {
  return new Set(
    (process.env.ADMIN_FIXTURES_MISSING ?? "")
      .split(",")
      .map((value) => value.trim())
      .filter(Boolean),
  );
}

const ANSWERED = "2026-12-14T08:55:00.000Z";

export function fixtureOverview(): OverviewPayload {
  const missing = missingSources();
  const loopMissing = missing.has("loop");
  const eventsMissing = missing.has("supabase");
  return {
    window: "24h",
    generated_at: ANSWERED,
    fire: loopMissing
      ? {
          status: "attention",
          reasons: [
            "1 open incident",
            "the loop API is not configured on this deployment (LOOP_API_URL / LOOP_API_TOKEN are unset)",
          ],
        }
      : {
          status: "attention",
          reasons: ["1 open incident", "2 loop hours jammed in the hours the loop API reports"],
        },
    kpis: [
      {
        key: "paid_calls",
        label: "Paid calls",
        value: eventsMissing ? null : 412,
        delta_pct: eventsMissing ? null : 18.4,
        series: [210, 240, 300, 280, 320, 356, 380, 412],
        source: "events where decision = pay",
        computed_at: eventsMissing ? null : ANSWERED,
        n: eventsMissing ? null : 9_812,
        ...(eventsMissing
          ? {}
          : {
              provenance: {
                kind: "count" as const,
                values: { "dev-loadgen": 40, "our-probe": 340, "operator-agent": 6, "unknown-agent": 26 },
              },
            }),
      },
      {
        key: "usdc_settled",
        label: "USDC settled",
        value: eventsMissing ? null : 14.284,
        delta_pct: eventsMissing ? null : -6.2,
        series: [9, 10, 12, 14, 13, 15, 15, 14.284],
        source: "events where decision = settled",
        computed_at: eventsMissing ? null : ANSWERED,
        n: eventsMissing ? null : 18_444,
        ...(eventsMissing
          ? {}
          : {
              provenance: {
                kind: "usdc" as const,
                values: { "dev-loadgen": 0.512, "our-probe": 13.45, "operator-agent": 0.3, "unknown-agent": 0.022 },
              },
            }),
      },
      {
        key: "loop_closures",
        label: "Loop closures",
        value: loopMissing ? null : 23,
        delta_pct: loopMissing ? null : 4.5,
        series: [12, 14, 13, 18, 19, 20, 22, 23],
        source: "loop API /telemetry · hours[].closed_total",
        computed_at: loopMissing ? null : "2026-12-14T08:00:00.000Z",
        n: loopMissing ? null : 24,
      },
      {
        key: "guard_refusals",
        label: "Guard refusals",
        value: eventsMissing ? null : 51,
        delta_pct: eventsMissing ? null : null,
        series: [8, 9, 11, 12, 13, 14, 15, 51],
        source: "events where decision = do_not_pay",
        computed_at: eventsMissing ? null : ANSWERED,
        n: eventsMissing ? null : 9_812,
      },
    ],
    zero_states: eventsMissing
      ? []
      : [
          {
            key: "incidents",
            label: "Incidents",
            count: 1,
            caption: "1 open incident, filed from the host bridge",
          },
          {
            key: "vouchguard_passes",
            label: "VouchGuard passes",
            count: 0,
            caption: "0 — awaiting first issue",
          },
        ],
    // The fixture mirrors the BFF's shape, not a mock of the component: same state fields, same
    // acceptance data (`axes`, `shapes`), so a screenshot exercises the real render path.
    decisions: eventsMissing
      ? {
          state: "unavailable",
          window: "24h",
          computed_at: null,
          buckets: [],
          series: [],
          total: 0,
          n: null,
          note: "events table not configured",
        }
      : {
          state: "ok",
          window: "24h",
          computed_at: ANSWERED,
          buckets: ["10:00Z", "11:00Z", "12:00Z", "13:00Z", "14:00Z", "15:00Z", "16:00Z", "17:00Z", "18:00Z", "19:00Z", "20:00Z", "21:00Z", "22:00Z", "23:00Z", "00:00Z", "01:00Z", "02:00Z", "03:00Z", "04:00Z", "05:00Z", "06:00Z", "07:00Z", "08:00Z", "09:00Z"],
          series: [
            { key: "pay", label: "Pay", values: [14, 16, 15, 18, 17, 16, 19, 18, 17, 16, 20, 18, 17, 19, 16, 18, 17, 20, 18, 16, 19, 17, 18, 13] },
            { key: "review", label: "Review", values: [2, 3, 2, 3, 2, 2, 3, 2, 3, 2, 3, 3, 2, 3, 3, 2, 3, 3, 2, 3, 2, 3, 3, 8] },
            { key: "do_not_pay", label: "Refuse", values: [1, 2, 2, 1, 2, 3, 2, 2, 1, 2, 2, 3, 2, 2, 1, 3, 2, 2, 2, 3, 2, 2, 3, 4] },
          ],
          total: 530,
          n: 530,
        },
    loop_chart: loopMissing
      ? {
          state: "unavailable",
          window: "24h",
          computed_at: null,
          buckets: [],
          throughput: [],
          queue_waiting: [],
          jam: [],
          jam_buckets: [],
          axes: ["closures", "queue_waiting"],
          shapes: ["solid", "dashed"],
          total_closures: 0,
          peak_queue: null,
          jam_hours: 0,
          reported: 0,
          note: "loop API not configured",
        }
      : {
          state: "ok",
          window: "24h",
          computed_at: "2026-12-14T08:00:00.000Z",
          buckets: ["10:00Z", "11:00Z", "12:00Z", "13:00Z", "14:00Z", "15:00Z", "16:00Z", "17:00Z", "18:00Z", "19:00Z", "20:00Z", "21:00Z", "22:00Z", "23:00Z", "00:00Z", "01:00Z", "02:00Z", "03:00Z", "04:00Z", "05:00Z", "06:00Z", "07:00Z", "08:00Z", "09:00Z"],
          throughput: [1, 0, 1, 2, 1, 0, 2, 1, 1, 0, 1, 2, 0, 1, 1, 2, 1, 0, 1, 2, 0, 1, 1, 1],
          queue_waiting: [8, 9, 11, 10, 9, 12, 15, 14, 13, 16, 18, 17, 22, 20, 24, 26, 31, 28, 22, 19, 17, 14, 11, 10],
          jam: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 0, 0, 0, 0, 0, 0, 0],
          jam_buckets: [15, 16],
          axes: ["closures", "queue_waiting"],
          shapes: ["solid", "dashed"],
          total_closures: 23,
          peak_queue: 31,
          jam_hours: 2,
          reported: 24,
        },
    actions: {
      state: "ok",
      window: "24h",
      computed_at: ANSWERED,
      n: 84,
      rows: [
        {
          id: 1160,
          title: "Ship the facilitator-cost block and schedule the generator",
          gate: "money — the operator must approve the spend",
          kind: "blocked",
          rank: 16,
          href: "/backlog#n1160",
        },
        {
          id: 1002,
          title: "List the PayStage MCP server in awesome-mcp-servers so agents can find it",
          gate: "identity — https://lobehub.com/publish-mcp redirects",
          kind: "blocked",
          rank: 33,
          href: "/backlog#n1002",
        },
        {
          id: 1222,
          title: "Fix the admin dashboard tabs: collapse empty cards, stop the overflow, and make each tab readable at a glance",
          gate: "none",
          kind: "claimable",
          rank: 0,
          href: "/backlog#n1222",
        },
      ],
    },
  };
}

export function fixtureProspects(): ProspectStats {
  const missing = missingSources();
  if (missing.has("supabase")) {
    return { total: 0, asOf: null, byCategory: [], byRegion: [], byVerdict: [], byEase: [], byMonetise: [], demandBuckets: [] };
  }
  return {
    total: 106,
    asOf: "2026-12-13T00:00:00.000Z",
    byCategory: [
      { key: "identity & credentialing infrastructure", count: 28 },
      { key: "agent commerce", count: 21 },
      { key: "data markets", count: 17 },
      { key: "payments", count: 14 },
      { key: "developer tooling", count: 11 },
    ],
    byRegion: [
      { key: "United States", count: 44 },
      { key: "European Union", count: 26 },
      { key: "Singapore", count: 9 },
      { key: "United Kingdom", count: 8 },
    ],
    byVerdict: [
      { key: "watch", count: 45 },
      { key: "pursue", count: 39 },
      { key: "reject", count: 22 },
    ],
    byEase: [
      { key: "easy", count: 30 },
      { key: "moderate", count: 51 },
      { key: "hard", count: 25 },
    ],
    byMonetise: [
      { key: "indirect", count: 48 },
      { key: "direct", count: 31 },
      { key: "none", count: 27 },
    ],
    demandBuckets: [
      { key: "0 payers", count: 61 },
      { key: "1–10 payers", count: 30 },
      { key: "11–100 payers", count: 12 },
      { key: "100+ payers", count: 3 },
    ],
  };
}

/**
 * The referral matrix's fixture: a sparse but non-empty grid, so the labelled cell shape is visible in a
 * screenshot. Two `dev-loadgen` referrals send paystage.xyz → 402board.com and one `unknown-agent` referral
 * sends 402board.com → intel402.xyz. Every other pair stays `—`. With the `supabase` source marked missing,
 * the panel gets the no-source state instead, which is the state production renders until #991 lands.
 */
export function fixtureReferralMatrix(): ReferralMatrixState {
  if (missingSources().has("supabase")) {
    return {
      status: "unavailable",
      windowDays: REFERRAL_WINDOW_DAYS,
      source: REFERRAL_SOURCE_LABEL,
      reason: "no_referral_source",
      message: REFERRAL_ABSENCE_MESSAGE,
    };
  }
  return {
    status: "available",
    windowDays: REFERRAL_WINDOW_DAYS,
    source: "fixture · events.referrer → destination",
    pairs: [
      { referrer: "paystage.xyz", destination: "402board.com", source: "dev-loadgen" },
      { referrer: "paystage.xyz", destination: "402board.com", source: "dev-loadgen" },
      { referrer: "402board.com", destination: "intel402.xyz", source: "unknown-agent" },
    ],
  };
}

export function fixtureQueue(window: OverviewWindow = "24h"): QueueData {
  const missing = missingSources();
  const loopMissing = missing.has("loop");
  const backlogMissing = missing.has("supabase") || missing.has("backlog");
  return {
    window,
    readAt: ANSWERED,
    telemetry: loopMissing
      ? {
          state: "not_configured",
          generatedAt: null,
          byState: [],
          closures: [],
          hoursCovered: null,
          p50Merge: null,
          p50Sample: null,
        }
      : {
          state: "ok",
          generatedAt: "2026-12-14T08:00:00.000Z",
          byState: [
            { key: "open", count: 61 },
            { key: "claimed", count: 14 },
            { key: "blocked", count: 9 },
            { key: "closed", count: 23 },
          ],
          closures: [
            { key: "2026-12-08", count: 3 },
            { key: "2026-12-09", count: 5 },
            { key: "2026-12-10", count: 2 },
            { key: "2026-12-11", count: 7 },
            { key: "2026-12-12", count: 4 },
            { key: "2026-12-13", count: 6 },
            { key: "2026-12-14", count: 1 },
          ],
          hoursCovered: 24,
          p50Merge: { minutes: 41, hour: "2026-12-14T08:00:00.000Z" },
          p50Sample: 24,
        },
    backlog: backlogMissing
      ? { state: "no_service_key", n: null, openByGate: [], oldestByGate: [], claimable: [], claimableN: null }
      : {
          state: "ok",
          n: 84,
          openByGate: [
            { key: "money", count: 16 },
            { key: "identity", count: 33 },
            { key: "external", count: 15 },
            { key: "identity — https://lobehub.com/publish-mcp redirects to https://lobehub.com/publish-mcp", count: 2 },
            { key: "date", count: 4 },
          ],
          oldestByGate: [
            { gate: "money", id: 1001, title: "a row that moves money" },
            {
              gate: "identity",
              id: 1002,
              title: "List the PayStage MCP server in awesome-mcp-servers so agents can find it",
            },
            { gate: "external", id: 1003, title: "Post the settlement count to the x402 board's public thread" },
            {
              gate: "identity — https://lobehub.com/publish-mcp redirects to https://lobehub.com/publish-mcp",
              id: 1004,
              title: "Publish the MCP server where agents can discover it",
            },
            { gate: "date", id: 1005, title: "Re-run the capture after the announced release date" },
          ],
          claimable: [
            {
              id: 1160,
              title: "Ship the facilitator-cost block and schedule the generator",
              gate: "money — the operator must approve the spend",
              claimed_by: null,
              lease_expires_at: null,
              filed_at: "2026-12-10T08:00:00.000Z",
            },
            {
              id: 1174,
              title: "Count the market's repeat payers from chain rather than from the volume capture's own summary",
              gate: "none",
              claimed_by: null,
              lease_expires_at: null,
              filed_at: "2026-12-11T09:00:00.000Z",
            },
            {
              id: 1188,
              title: "List the PayStage MCP server in awesome-mcp-servers so agents can find it",
              gate: "identity",
              claimed_by: null,
              lease_expires_at: null,
              filed_at: "2026-12-12T10:00:00.000Z",
            },
            {
              id: 1201,
              title: "Archive the raw 402 challenge body and headers for every probed host — the longitudinal asset we are not keeping",
              gate: "none",
              claimed_by: null,
              lease_expires_at: null,
              filed_at: "2026-12-13T12:00:00.000Z",
            },
            {
              id: 1222,
              title: "Fix the admin dashboard tabs: collapse empty cards, stop the overflow, and make each tab readable at a glance",
              gate: "none",
              claimed_by: null,
              lease_expires_at: null,
              filed_at: "2026-12-13T22:00:00.000Z",
            },
          ],
          claimableN: 61,
          oldestClaim: {
            id: 1187,
            title: "Hold the oldest active lane claim until its lease is renewed",
            claimedBy: "lane/1222-admin-tabs-fix",
            filedAt: "2026-12-12T09:00:00.000Z",
            ageDays: 2,
          },
        },
  };
}

export function fixtureMachine(): MachineData {
  const missing = missingSources();
  const loopMissing = missing.has("loop");
  return {
    readAt: ANSWERED,
    ci: {
      state: "ok",
      token: false,
      runs: [
        {
          name: "CI",
          conclusion: "success",
          status: "completed",
          createdAt: "2026-12-14T07:40:00.000Z",
          sha: "abcdef1234567890abcdef1234567890abcdef12",
          url: "https://github.com/base-buzz/paystage/actions/runs/1",
        },
        {
          name: "scheduled-research",
          conclusion: "cancelled",
          status: "completed",
          createdAt: "2026-12-14T06:00:00.000Z",
          sha: "1234567890abcdef1234567890abcdef12345678",
          url: "https://github.com/base-buzz/paystage/actions/runs/2",
        },
        {
          name: "release-canary",
          conclusion: "in_progress",
          status: "in_progress",
          createdAt: "2026-12-14T05:12:00.000Z",
          sha: "9f8e7d6c5b4a39281706f5e4d3c2b1a098765432",
          url: "https://github.com/base-buzz/paystage/actions/runs/3",
        },
      ],
      n: 3,
    },
    deploy: {
      console: { sha: "be03f6bf1234567890abcdef1234567890abcdef", builtAt: "2026-12-14T04:00:00.000Z", source: "local" },
      absent: "no deploy ledger is reachable from the Worker",
    },
    canary: { version: "0.4.0-canary.93", publishedAt: "2026-12-14T09:00:00.000Z", state: "ok" },
    scheduler: loopMissing
      ? { state: "not_configured", newestHour: null, generatedAt: null, sessionCount: null }
      : { state: "ok", newestHour: "2026-12-14T08:00:00.000Z", generatedAt: "2026-12-14T08:52:00.000Z", sessionCount: 3 },
  };
}

const SEEDS: Seed[] = [
  {
    id: "R160",
    lever: "R",
    question: "does the gateway serve a priced challenge to an unauthenticated agent, and what does the 402 body carry?",
    settled_by: "one probe",
    feeds: null,
    status: "answered",
    promoted_to: null,
    produced_rows: ["#1101", "#1102"],
    rejected_reason: null,
    source: null,
    created_at: "2026-12-09T00:00:00.000Z",
    updated_at: "2026-12-12T00:00:00.000Z",
  },
  {
    id: "R161",
    lever: "D",
    question: "which x402 facilitators publish a settlement count, and how many of the 47 members serve a 402 at all?",
    settled_by: "47 probes",
    feeds: null,
    status: "answered",
    promoted_to: null,
    produced_rows: ["#1104"],
    rejected_reason: null,
    source: null,
    created_at: "2026-12-10T00:00:00.000Z",
    updated_at: "2026-12-13T00:00:00.000Z",
  },
  {
    id: "R162",
    lever: "R",
    question: "is the loop's merge median improving after the parallel-lane change, and what does a conflict cost in minutes?",
    settled_by: "two weeks of loop events",
    feeds: null,
    status: "open",
    promoted_to: null,
    produced_rows: [],
    rejected_reason: null,
    source: null,
    created_at: "2026-12-07T00:00:00.000Z",
    updated_at: "2026-12-13T18:00:00.000Z",
  },
  {
    id: "R163",
    lever: "P",
    question: "which markets publish a repeat-payer count we can compare against our own?",
    settled_by: "market sweep",
    feeds: null,
    status: "rejected",
    promoted_to: null,
    produced_rows: [],
    rejected_reason: "no public source states a repeat-payer denominator",
    source: null,
    created_at: "2026-12-11T00:00:00.000Z",
    updated_at: "2026-12-13T00:00:00.000Z",
  },
  {
    id: "R164",
    lever: "R",
    question: "do the researched targets actually answer a priced challenge, and how many were reachable in the window?",
    settled_by: "106 probes",
    feeds: null,
    status: "promoted",
    promoted_to: "#1210",
    produced_rows: [],
    rejected_reason: null,
    source: null,
    created_at: "2026-12-12T00:00:00.000Z",
    updated_at: "2026-12-13T00:00:00.000Z",
  },
];

export function fixtureResearchSeeds(): Seed[] {
  return SEEDS;
}

export function fixtureResearch(window: OverviewWindow = "24h") {
  const missing = missingSources();
  if (missing.has("supabase")) return buildResearch({ state: "no_service_key" }, window, NOW);
  return buildResearch({ state: "ok", seeds: SEEDS }, window, NOW);
}

export function fixtureMarket() {
  return buildMarket(NOW);
}

function settlement(overrides: Partial<Settlement>): Settlement {
  return {
    ts: "2026-12-14T06:12:00.000Z",
    amountUsdc: 0.002,
    payer: "0x9f8e7d6c5b4a39281706f5e4d3c2b1a098765432",
    network: "eip155:8453",
    txHash: "0xabcdef1234567890abcdef1234567890abcdef1234567890abcdef1234567890",
    source: "our-probe",
    ...overrides,
  };
}

export function fixtureMoney(window: OverviewWindow = "24h") {
  const missing = missingSources();
  if (missing.has("supabase")) {
    return summariseMoney({ state: "no_service_key", n: null, asOf: null, settlements: [], truncated: false, payersMissing: null }, window, NOW);
  }
  const rows = [
    settlement({ ts: "2026-12-14T06:12:00.000Z" }),
    settlement({
      ts: "2026-12-13T05:44:00.000Z",
      amountUsdc: 0.018,
      payer: "0x1111111111111111111111111111111111111111",
      txHash: "0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
      source: "dev-loadgen",
    }),
    settlement({ ts: "2026-12-11T05:02:00.000Z", amountUsdc: 0.0005, payer: null, txHash: null, source: "unknown-agent" }),
    settlement({
      ts: "2026-12-10T04:31:00.000Z",
      amountUsdc: 0.4,
      network: "eip155:84532",
      txHash: "0xcccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc",
      source: "operator-agent",
    }),
    settlement({
      ts: "2026-12-09T03:58:00.000Z",
      amountUsdc: 1.25,
      network: "eip155:8453",
      txHash: "0xdddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd",
      source: "test",
    }),
  ];
  const paidCounts = { "dev-loadgen": 40, "our-probe": 250, "operator-agent": 6, "unknown-agent": 16 } as const;
  const paidUsdc = { "dev-loadgen": 0.012, "our-probe": 4.25, "operator-agent": 0.4, "unknown-agent": 0.018 } as const;
  const buckets = seriesBuckets(window, NOW);
  // Spread the fixture's paid-call counts over the window so the chart shows a trend rather than one spike.
  const paidDaily = buckets.map((bucket, index) => {
    const weights = [0.12, 0.14, 0.12, 0.15, 0.13, 0.16, 0.18];
    const w = weights[Math.round((index / Math.max(1, buckets.length - 1)) * (weights.length - 1))]!;
    const counts = {
      "dev-loadgen": index === buckets.length - 1 ? 10 : Math.round(40 * w / (1 - 0.18) * 0.18),
      "our-probe": Math.round((250 * w) / 1.15),
      "operator-agent": index === buckets.length - 1 ? 1 : 1,
      "unknown-agent": Math.round((16 * w) / 0.9),
    };
    return {
      key: bucket.key,
      counts,
      usdc: {
        "dev-loadgen": Math.round((0.012 * w) * 1_000_000) / 1_000_000,
        "our-probe": Math.round((4.25 * w) * 1_000_000) / 1_000_000,
        "operator-agent": Math.round((0.4 * w) * 1_000_000) / 1_000_000,
        "unknown-agent": Math.round((0.018 * w) * 1_000_000) / 1_000_000,
      },
    };
  });
  // Keep the window totals exact after the spread: the last bucket carries the rounding remainder per label.
  for (const label of ["dev-loadgen", "our-probe", "operator-agent", "unknown-agent"] as const) {
    const assigned = paidDaily.reduce((sum, day) => sum + day.counts[label], 0);
    paidDaily[paidDaily.length - 1]!.counts[label] += paidCounts[label] - assigned;
  }
  const paid = {
    ...emptyPaidCallsRead("ok", 312),
    asOf: ANSWERED,
    counts: { ...paidCounts },
    usdc: { ...paidUsdc },
    daily: paidDaily,
  };
  return summariseMoney(
    { state: "ok", n: rows.length, asOf: ANSWERED, settlements: rows, truncated: false, payersMissing: 1 },
    window,
    NOW,
    { paid, ever: { settled: true, payingAddress: true, paidCalls: true } },
  );
}

const TRAFFIC_FIXTURE_ROWS: TrafficEventRow[] = [
  {
    ts: "2026-12-14T08:42:00.000Z",
    source: "unknown-agent",
    client_package: "@paystage/mcp",
    payer: "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
    channel: "x402scan",
    tool: "mcp",
  },
  {
    ts: "2026-12-14T08:10:00.000Z",
    source: "unknown-agent",
    client_package: "@paystage/mcp",
    payer: "0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
    channel: null,
    tool: "intel402.seller",
  },
  {
    ts: "2026-12-14T07:30:00.000Z",
    source: "unknown-agent",
    client_package: null,
    payer: "0xcccccccccccccccccccccccccccccccccccccccc",
    channel: "registry",
    tool: "x402_guard",
  },
  {
    ts: "2026-12-14T07:00:00.000Z",
    source: "dev-loadgen",
    client_package: null,
    payer: "0x1111111111111111111111111111111111111111",
    channel: "landing",
    tool: "board.leaderboard",
  },
  {
    ts: "2026-12-14T06:40:00.000Z",
    source: "dev-loadgen",
    client_package: "@paystage/x402-guard",
    payer: null,
    channel: null,
    tool: "vouchguard.pass",
  },
  {
    ts: "2026-12-14T06:20:00.000Z",
    source: "our-probe",
    client_package: "@paystage/mcp",
    payer: null,
    channel: null,
    tool: "mcp",
  },
  {
    ts: "2026-12-14T06:05:00.000Z",
    source: "test",
    client_package: null,
    payer: null,
    channel: null,
    tool: "mint.register",
  },
  {
    ts: "2026-12-14T05:50:00.000Z",
    source: "operator-agent",
    client_package: "@paystage/mcp",
    payer: "0xdddddddddddddddddddddddddddddddddddddddd",
    channel: null,
    tool: "mcp",
  },
];

/** A fixture package's last-week downloads split across stable / canary / stage with a fixed ratio. */
function fixtureVersionCounts(rawWeek: number): VersionClassCounts {
  const stable = Math.round(rawWeek * 0.32);
  const stage = Math.round(rawWeek * 0.08);
  const canary = Math.max(0, rawWeek - stable - stage);
  return { stable, canary, stage, other: 0 };
}

/** Seven daily points ending 2026-12-14 that sum exactly to the package's raw week. */
function fixtureDailySeries(rawWeek: number): DailyDownloadPoint[] {
  const weights = [0.12, 0.13, 0.15, 0.14, 0.16, 0.15, 0.15];
  const end = Date.parse("2026-12-14T00:00:00.000Z");
  const points: DailyDownloadPoint[] = [];
  let previous = 0;
  let cumulative = 0;
  weights.forEach((weight, index) => {
    cumulative += weight;
    const target = index === weights.length - 1 ? rawWeek : Math.round(rawWeek * cumulative);
    const day = new Date(end - (weights.length - 1 - index) * 86_400_000).toISOString().slice(0, 10);
    points.push({ day, downloads: Math.max(0, target - previous) });
    previous = target;
  });
  return points;
}

export function fixtureTraffic(window: OverviewWindow = "7d") {
  const missing = missingSources();
  const eventsMissing = missing.has("supabase");
  const npmMissing = missing.has("npm");
  const weeklyAboveFloor = [320, 360, 340, 390, 410, 380, 430, 450, 420, 480, 520, 620];
  const weekly = npmMissing
    ? []
    : weeklyAboveFloor.map((aboveFloor, index) => {
        const week = new Date(NOW - (11 - index) * 7 * 86_400_000).toISOString().slice(0, 10);
        return { week, raw: index === 11 ? 6_280 : aboveFloor + 5_950, aboveFloor };
      });
  const downloads = npmMissing
    ? summariseDownloads(
        NPM_PACKAGES.map((name) => ({ name, state: "unreachable" as const, rawWeek: null })),
        ANSWERED,
      )
    : summariseDownloads(
        [
          { name: "@paystage/mcp", rawWeek: 1_650 },
          { name: "@paystage/x402-guard", rawWeek: 1_190 },
          { name: "@paystage/ai-sdk", rawWeek: 1_240 },
          { name: "@paystage/eliza-plugin", rawWeek: 1_300 },
          { name: "@paystage/n8n", rawWeek: 900 },
        ].map(({ name, rawWeek }) => ({
          name,
          state: "ok" as const,
          rawWeek,
          versions: fixtureVersionCounts(rawWeek),
          daily: fixtureDailySeries(rawWeek),
        })),
        ANSWERED,
        undefined,
        weekly,
      );
  const read: TrafficRead = eventsMissing
    ? { state: "no_service_key", n: null, asOf: null, truncated: false }
    : { state: "ok", n: TRAFFIC_FIXTURE_ROWS.length, asOf: ANSWERED, truncated: false };
  const ever: TrafficEver = eventsMissing
    ? { events: null, externalCalls: null, externalPayers: null }
    : { events: true, externalCalls: true, externalPayers: true };
  return summariseTraffic(eventsMissing ? [] : TRAFFIC_FIXTURE_ROWS, window, NOW, read, ever, downloads);
}


function spendRow(overrides: Partial<SpendRow>): SpendRow {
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

/**
 * The Spend tab's fixture: the shape the live ledger had on 2026-12-14 (5 calls today, $0.000153,
 * 0 unpriced) plus two earlier unpriced rows so `n unpriced` is visible in a screenshot. The price
 * quote is eight hours old at the fixture's clock, so the age line renders without being stale.
 */
export function fixtureSpend() {
  const missing = missingSources();
  if (missing.has("supabase")) {
    return summariseSpend({ state: "no_service_key", n: null, asOf: null, rows: [], truncated: false }, NOW);
  }
  const rows: SpendRow[] = [
    spendRow({ id: 1, at: "2026-12-09T06:02:00.000Z", provider: "google", model: "gemini-3-flash-preview", tokens_in: "900", tokens_out: "60", usd: "0.00042", source: "research" }),
    spendRow({ id: 2, at: "2026-12-10T02:15:00.000Z", provider: "z-ai", model: "glm-5.3-flash-ultrafast", tokens_in: "1200", tokens_out: "120", usd: "0.000072", source: "probe" }),
    spendRow({ id: 3, at: "2026-12-11T07:41:00.000Z", provider: "google", model: "gemini-3-pro-image", tokens_in: "640", tokens_out: "0", usd: null, source: "backfill", note: "quote window expired" }),
    spendRow({ id: 4, at: "2026-12-11T07:42:00.000Z", provider: "google", model: "gemini-3-pro-image", tokens_in: "640", tokens_out: "0", usd: null, source: "backfill", note: "quote window expired" }),
    spendRow({ id: 5, at: "2026-12-12T04:30:00.000Z", provider: "openai", model: "o4-mini", tokens_in: "700", tokens_out: "30", usd: "0.000063", source: "cos" }),
    spendRow({ id: 6, at: "2026-12-13T22:10:00.000Z", provider: "deepseek", model: "deepseek-v4.1-flash-ultrafast", tokens_in: "480", tokens_out: "40", usd: "0.000015", source: "lane" }),
    spendRow({ id: 7, at: "2026-12-14T02:09:00.000Z", provider: "openai", model: "o4-mini", tokens_in: "1000", tokens_out: "20", usd: "0.000081", source: "lane" }),
    spendRow({ id: 8, at: "2026-12-14T03:21:00.000Z", provider: "google", model: "gemini-3-flash-preview", tokens_in: "500", tokens_out: "8", usd: "0.000027", source: "lane" }),
    spendRow({ id: 9, at: "2026-12-14T04:44:00.000Z", provider: "z-ai", model: "glm-5.3-flash-ultrafast", tokens_in: "300", tokens_out: "30", usd: "0.000018", source: "cos" }),
    spendRow({ id: 10, at: "2026-12-14T06:12:00.000Z", provider: "deepseek", model: "deepseek-v4.1-flash-ultrafast", tokens_in: "480", tokens_out: "40", usd: "0.000015", source: "probe" }),
    spendRow({ id: 11, at: "2026-12-14T08:12:00.000Z", provider: "openai", model: "o4-mini", tokens_in: "1000", tokens_out: "20", usd: "0.000012", source: "lane" }),
  ];
  return summariseSpend(
    { state: "ok", n: rows.length, asOf: rows.at(-1)?.at ?? null, rows, truncated: false },
    NOW,
  );
}

/**
 * The Properties tab's fixture (#1175).
 *
 * It uses the same row builders the live reader uses, so the coverage line, the measured-zero vs
 * `not measured` distinction and the as-of on every row are the real code paths. `mint` can be
 * marked missing to show a property with no measurement; by default the402pump.fun has no measured
 * number (season state is a fact, endpoints launched is not instrumented), which is the honest
 * production state of the instrumentation.
 */
export function fixturePropertyPerformance(): PropertyPerformanceData {
  const missing = missingSources();
  const supabaseMissing = missing.has("supabase");
  const mintMissing = supabaseMissing || missing.has("mint");
  const readAt = ANSWERED;
  const traffic = fixtureTraffic();

  const faucet: RowsRead<{ created_at?: string }> = supabaseMissing
    ? { ok: false, reason: "no_service_key" }
    : {
        ok: true,
        rows: Array.from({ length: 12 }, (_, index) => ({
          created_at: new Date(Date.parse(ANSWERED) - index * 3_600_000).toISOString(),
        })),
      };

  const vouchCount = supabaseMissing
    ? ({ ok: false, reason: "no_service_key" } as const)
    : ({ ok: true, count: 3 } as const);
  const vouchLatest: RowsRead<{ created_at?: string }> = supabaseMissing
    ? { ok: false, reason: "no_service_key" }
    : { ok: true, rows: [{ created_at: "2026-12-14T06:40:00.000Z" }] };

  const intelEvents: RowsRead<{
    ts?: string | null;
    tool?: string | null;
    decision?: string | null;
    amount_usdc?: string | null;
  }> = supabaseMissing
    ? { ok: false, reason: "no_service_key" }
    : {
        ok: true,
        rows: [
          { ts: "2026-12-14T08:40:00.000Z", tool: "intel402/seller", decision: "settled", amount_usdc: "0.2" },
          { ts: "2026-12-14T07:15:00.000Z", tool: "intel402/category", decision: "settled", amount_usdc: "0.1" },
          { ts: "2026-12-14T06:10:00.000Z", tool: "intel402/cost", decision: "settled", amount_usdc: "0.05" },
          { ts: "2026-12-13T23:20:00.000Z", tool: "intel402/seller", decision: "settled", amount_usdc: "0.2" },
          { ts: "2026-12-14T08:41:00.000Z", tool: "intel402.seller", decision: "answered", amount_usdc: null },
        ],
      };

  const mintCount = mintMissing
    ? ({ ok: false, reason: "no_service_key" } as const)
    : ({ ok: true, count: 1 } as const);
  const mintLatest: RowsRead<{ created_at?: string }> = mintMissing
    ? { ok: false, reason: "no_service_key" }
    : { ok: true, rows: [{ created_at: "2026-12-14T02:07:32.719Z" }] };

  const rows = [
    boardRow(readAt),
    paystageRow(readAt, traffic, faucet),
    vouchguardRow(readAt, vouchCount, vouchLatest),
    intel402Row(readAt, intelEvents),
    pumpRow(readAt, NOW),
    mint402Row(readAt, mintCount, mintLatest),
  ];
  return assemblePropertyPerformance(rows, readAt);
}


/**
 * The `admin_daily` fixture (#1328): seven UTC days of queue states, oldest-claim age and
 * per-property traffic, so the three wave-2 panels can be screenshotted and tested drawing a line
 * before the production rollup has accumulated its own week. Missing sources return a named read
 * failure, never an empty ok series.
 */
export function fixtureAdminDaily(window: OverviewWindow = "7d"): AdminDailyData {
  const missing = missingSources();
  if (missing.has("supabase") || missing.has("loop")) return emptyAdminDaily(window, NOW, "no_service_key");
  const days = ["2026-12-08", "2026-12-09", "2026-12-10", "2026-12-11", "2026-12-12", "2026-12-13", "2026-12-14"];
  const states: Array<[string, number, number]> = [
    ["queued", 9, 1],
    ["proposed", 1, 0],
    ["taken", 12, 1],
    ["blocked", 8, 1],
    ["failed", 3, 0],
    ["closed", 21, 2],
    ["cancelled", 1, 0],
  ];
  const traffic: Array<[string, number, number]> = [
    ["402board.com", 2, 1],
    ["paystage.xyz", 120, 8],
    ["vouchguard.app", 1, 1],
    ["intel402.xyz", 3, 1],
    ["the402pump.fun", 0, 0],
    ["mint402.xyz", 1, 1],
  ];
  const oldestClaimMinutes = [130, 275, 410, 620, 890, 1440, 2880];
  const rows: AdminDailyRow[] = [];
  days.forEach((day, index) => {
    const capturedAt = `${day}T23:55:00.000Z`;
    for (const [state, base, step] of states) {
      rows.push({ day, metric: `queue.state.${state}`, value: base + step * index, captured_at: capturedAt });
    }
    // Ends at 2,880 min so the latest point matches the fixture scorecard's 2d oldest claim.
    rows.push({ day, metric: "queue.oldest_claim_minutes", value: oldestClaimMinutes[index]!, captured_at: capturedAt });
    for (const [domain, base, step] of traffic) {
      rows.push({ day, metric: `property.traffic.${domain}`, value: base + step * index, captured_at: capturedAt });
    }
  });
  return summariseAdminDaily(rows, { window, now: NOW, recordingSince: days[0] });
}
