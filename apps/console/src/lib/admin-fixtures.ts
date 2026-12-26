import "server-only";

import { seriesBuckets, type OverviewPayload, type OverviewWindow } from "@/lib/admin-overview";
import { buildMarket } from "@/lib/admin-market";
import { emptyPaidCallsRead, summariseMoney, type Settlement } from "@/lib/admin-money";
import { buildResearch } from "@/lib/admin-research";
import type { LoopResearchRead } from "@/lib/admin-loop";
import type { MachineData, OldestClaimRead } from "@/lib/admin-machine";
import type { TelemetryManagerRead } from "@/lib/admin-telemetry-manager";
import { buildMergeHealthRecord, type MergeHealthRecord, type MergeLane } from "@/lib/merge-health";
import type { QueueData, QueueItem } from "@/lib/admin-queue";
import type { ChangeRow } from "@/lib/competitors";
import type { CompetitorsData } from "@/lib/competitors-read";
import { summariseLanes, type LanesRead } from "@/lib/admin-lanes";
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
 * Fixture mode: render the ten tabs against fixed data so they can be screenshotted without a wallet.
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

/**
 * #1744: the Lanes fixture — three taken rows, one lease already expired, so the live/stale split and the
 * age column are renderable without a DB. `ADMIN_FIXTURES_MISSING=lanes` renders the view as absent.
 */
export function fixtureLanes(now: number = Date.parse("2026-12-14T08:00:00.000Z")): LanesRead {
  if (missingSources().has("lanes") || missingSources().has("loop")) return { state: "view_missing", rows: [], n: null };
  return {
    state: "ok",
    n: 3,
    rows: [
      { id: 1739, title: "Extend /wallets/:address unsupported_chain to the census non-EVM chains", repo: "paystage", taken_by: "session-28aac3ad-ab10-46cc-be8d-d5236fffb0a8", taken_at: "2026-12-14T06:10:00.000Z", lease_expires_at: "2026-12-14T09:20:00.000Z" },
      { id: 1742, title: "Classify every accept's payability in the sweep", repo: "paystage", taken_by: "session-658cd043-bd50-4890-8c23-38e716028ece", taken_at: "2026-12-14T07:25:00.000Z", lease_expires_at: "2026-12-14T07:35:00.000Z" },
      { id: 1730, title: "Add a Kiro adapter to the skill PreToolUse hook", repo: "paystage", taken_by: "session-90f8205f-ca4b-40ff-b1da-3aba8b9da762", taken_at: "2026-12-14T07:50:00.000Z", lease_expires_at: null },
    ],
  };
}

const QUEUE_ITEMS: QueueItem[] = [
  { id: 1160, title: "Ship the facilitator-cost block and schedule the generator", state: "queued", gate: "money", created_at: "2026-12-10T08:00:00.000Z", closed_at: null },
  { id: 1174, title: "Count the market's repeat payers from chain rather than from the volume capture's own summary", state: "queued", gate: null, created_at: "2026-12-11T09:00:00.000Z", closed_at: null },
  { id: 1188, title: "List the PayStage MCP server in awesome-mcp-servers so agents can find it", state: "blocked", gate: "identity", created_at: "2026-12-12T10:00:00.000Z", closed_at: null },
  { id: 1201, title: "Archive the raw 402 challenge body and headers for every probed host — the longitudinal asset we are not keeping", state: "queued", gate: null, created_at: "2026-12-13T12:00:00.000Z", closed_at: null },
  { id: 1222, title: "Fix the admin dashboard tabs: collapse empty cards, stop the overflow, and make each tab readable at a glance", state: "queued", gate: null, created_at: "2026-12-13T22:00:00.000Z", closed_at: null },
  { id: 1230, title: "a row closed in one hour", state: "closed", gate: null, created_at: "2026-12-13T10:00:00.000Z", closed_at: "2026-12-13T11:00:00.000Z" },
  { id: 1231, title: "a row closed in ninety minutes", state: "closed", gate: null, created_at: "2026-12-13T12:00:00.000Z", closed_at: "2026-12-13T13:30:00.000Z" },
  { id: 1232, title: "a row closed in two hours", state: "closed", gate: null, created_at: "2026-12-13T14:00:00.000Z", closed_at: "2026-12-13T16:00:00.000Z" },
  { id: 1233, title: "a row closed in three hours", state: "closed", gate: null, created_at: "2026-12-13T17:00:00.000Z", closed_at: "2026-12-13T20:00:00.000Z" },
  { id: 1234, title: "a row closed in four hours", state: "closed", gate: null, created_at: "2026-12-14T01:00:00.000Z", closed_at: "2026-12-14T05:00:00.000Z" },
  { id: 1235, title: "a row closed before the 24h window", state: "closed", gate: null, created_at: "2026-12-11T09:00:00.000Z", closed_at: "2026-12-12T09:00:00.000Z" },
  { id: 1001, title: "a row that moves money", state: "blocked", gate: "money", created_at: "2026-12-12T08:55:00.000Z", closed_at: null },
  { id: 1002, title: "List the PayStage MCP server in awesome-mcp-servers so agents can find it", state: "blocked", gate: "identity", created_at: "2026-12-11T08:55:00.000Z", closed_at: null },
  { id: 1003, title: "Post the settlement count to the x402 board's public thread", state: "blocked", gate: "external", created_at: "2026-12-10T08:55:00.000Z", closed_at: null },
  { id: 1004, title: "Publish the MCP server where agents can discover it", state: "blocked", gate: "identity", created_at: "2026-12-09T08:55:00.000Z", closed_at: null },
  { id: 1005, title: "Re-run the capture after the announced release date", state: "blocked", gate: "date", created_at: "2026-12-13T08:55:00.000Z", closed_at: null },
];

export function fixtureQueue(window: OverviewWindow = "24h"): QueueData {
  const missing = missingSources();
  const loopMissing = missing.has("loop");
  const healthMissing = missing.has("health");
  const backlogMissing = missing.has("supabase") || missing.has("backlog");
  const emptyHealth = (state: "not_configured" | "missing") => ({
    state,
    asOf: null,
    window: null,
    conflictRate: null,
    lanes: null,
    claimAge: null,
    closures: null,
  });
  const lanes = summariseLanes(fixtureLanes(Date.parse(ANSWERED)), Date.parse(ANSWERED));
  return {
    window,
    readAt: ANSWERED,
    lanes,
    telemetry: loopMissing
      ? {
          state: "not_configured",
          generatedAt: null,
          byState: [],
          closures: [],
          hoursCovered: null,
          mergeHealth: emptyHealth("not_configured"),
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
          mergeHealth: healthMissing
            ? emptyHealth("missing")
            : {
                state: "ok",
                asOf: "2026-12-14T08:00:00.000Z",
                window: "24h",
                conflictRate: {
                  n: 64,
                  mergeAttempts: 64,
                  successes: 47,
                  mergeFailures: 17,
                  conflictFailures: 8,
                  conflictPct: 12.5,
                  failurePct: 26.6,
                  byReason: [
                    { key: "needs-rebase", count: 8 },
                    { key: "ci-failed", count: 6 },
                    { key: "no-sha", count: 3 },
                  ],
                  asOf: "2026-12-14T08:00:00.000Z",
                  window: "24h",
                },
                lanes: {
                  n: 12,
                  inFlight: 12,
                  cap: 15,
                  limiting: "memory",
                  capAsOf: "2026-12-14T07:55:00.000Z",
                  capSource: "docs/state/lane-cap.json",
                  capNote: null,
                  overCap: false,
                  staleClaims: 1,
                  takenClaims: 13,
                  oldestClaimMinutes: 117.8,
                  asOf: "2026-12-14T08:00:00.000Z",
                  window: "24h",
                },
                claimAge: {
                  n: 13,
                  ttlMinutes: 120,
                  ttlSource: "lane-spawn DEFAULT_TTL_MIN (120m)",
                  bins: [
                    { key: "b0_15", label: "0–15m", fromMin: 0, toMin: 15, count: 5, pastTtl: false },
                    { key: "b15_30", label: "15–30m", fromMin: 15, toMin: 30, count: 3, pastTtl: false },
                    { key: "b30_45", label: "30–45m", fromMin: 30, toMin: 45, count: 1, pastTtl: false },
                    { key: "b45_60", label: "45–60m", fromMin: 45, toMin: 60, count: 0, pastTtl: false },
                    { key: "b60_75", label: "60–75m", fromMin: 60, toMin: 75, count: 1, pastTtl: false },
                    { key: "b75_90", label: "75–90m", fromMin: 75, toMin: 90, count: 0, pastTtl: false },
                    { key: "b90_105", label: "90–105m", fromMin: 90, toMin: 105, count: 1, pastTtl: false },
                    { key: "b105_120", label: "105–120m", fromMin: 105, toMin: 120, count: 1, pastTtl: false },
                    { key: "gt_120", label: ">120m", fromMin: 120, toMin: null, count: 1, pastTtl: true },
                  ],
                  pastTtlClaims: 1,
                  oldestMinutes: 154.2,
                  asOf: "2026-12-14T08:00:00.000Z",
                  window: "24h",
                },
                closures: {
                  n: 8,
                  onAttempt: 6,
                  neededRebase: 2,
                  days: [
                    { key: "2026-12-13", onAttempt: 2, neededRebase: 1, total: 3 },
                    { key: "2026-12-14", onAttempt: 4, neededRebase: 1, total: 5 },
                  ],
                  asOf: "2026-12-14T08:00:00.000Z",
                  window: "24h",
                },
              },
        },
    items: loopMissing
      ? { state: "not_configured", generatedAt: null, rows: [], p50Close: null }
      : {
          state: "ok",
          generatedAt: "2026-12-14T08:00:00.000Z",
          rows: QUEUE_ITEMS,
          // Closed in the 24h window ending at ANSWERED: 60, 90, 120, 180, 240 minutes → p50 = 120.
          p50Close: { minutes: 120, n: 5 },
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

const MERGE_BASE = {
  ref: "origin/main",
  sha: "ea4fd2710677669a084bf0916535ea80e20a235b",
  committed: "2026-12-13T22:50:02Z",
};

/** The 2026-12-13 measured shapes: 4 clean · 12 one · 21 few · 22 abandoned · 33 empty. */
export function fixtureMergeHealth(): MergeHealthRecord {
  const lanes: MergeLane[] = [];
  for (let i = 1; i <= 33; i++) {
    lanes.push({
      lane: `lane/empty-${String(i).padStart(2, "0")}`,
      ahead: 0,
      conflictCount: 0,
      conflictFiles: [],
      soleBlocker: null,
      classification: "empty",
    });
  }
  for (let i = 1; i <= 4; i++) {
    lanes.push({
      lane: `lane/clean-${String(i).padStart(2, "0")}`,
      ahead: 2,
      conflictCount: 0,
      conflictFiles: [],
      soleBlocker: null,
      classification: "clean",
    });
  }
  const oneFiles = [
    ...Array.from({ length: 9 }, () => "docs/research-backlog.md"),
    ...Array.from({ length: 2 }, () => "docs/state/host-queue.md"),
    "docs/backlog.md",
  ];
  oneFiles.forEach((file, index) => {
    lanes.push({
      lane: `lane/one-${String(index + 1).padStart(2, "0")}`,
      ahead: 3,
      conflictCount: 1,
      conflictFiles: [file],
      soleBlocker: file,
      classification: "one",
    });
  });
  const leadFiles = ["docs/research-backlog.md", "docs/state/host-queue.md", "docs/backlog.md"];
  const tailFiles = [
    "bin/research-pick.mjs",
    "docs/status/2026-12-12.md",
    "bin/lib/findings-rows.mjs",
    "bin/research-coverage.mjs",
    "bin/loop-accept.mjs",
    "docs/research/r1001-coinbase-wallet-x402.md",
    "bin/pipeline-status.mjs",
    "bin/loop-api.mjs",
    "docs/state/board.md",
    "docs/state/human-queue.md",
    "docs/state/loop-snapshot.json",
    "docs/state/properties.md",
  ];
  for (let i = 0; i < 21; i++) {
    const conflictFiles = [leadFiles[i % leadFiles.length], tailFiles[i % tailFiles.length], tailFiles[(i + 4) % tailFiles.length]].sort();
    lanes.push({
      lane: `lane/few-${String(i + 1).padStart(2, "0")}`,
      ahead: 4,
      conflictCount: conflictFiles.length,
      conflictFiles,
      soleBlocker: null,
      classification: "few",
    });
  }
  for (let i = 0; i < 22; i++) {
    const conflictFiles = [...leadFiles, ...tailFiles.slice(0, 9)].sort();
    lanes.push({
      lane: `lane/abandoned-${String(i + 1).padStart(2, "0")}`,
      ahead: 12,
      conflictCount: conflictFiles.length,
      conflictFiles,
      soleBlocker: null,
      classification: "abandoned",
    });
  }
  return buildMergeHealthRecord({
    base: MERGE_BASE,
    lanes,
    abandonedAbove: 10,
    measuredAt: "2026-12-13T22:50:02.000Z",
  });
}

export function fixtureOldestClaim(): OldestClaimRead {
  return {
    state: "ok",
    asOf: ANSWERED,
    claimed: 10,
    live: 10,
    stale: 0,
    cap: null,
    oldestMinutes: 1648,
  };
}

/**
 * Telemetry Manager snapshot fixture (#1614): the measured 2026-12-18 shape scaled to the fixture clock, with a
 * failed zone, a measured zero (OOM kills and stalled approvals), and unhealthy schedule targets so every
 * "not recorded" vs measured-zero path is renderable. `ADMIN_FIXTURES_MISSING=telemetry` turns the live path off.
 */
export function fixtureTelemetryManager(): TelemetryManagerRead {
  const missing = missingSources();
  if (missing.has("telemetry") || missing.has("tm")) return { state: "not_configured", snapshot: null };
  const scorecard24 = {
    at: ANSWERED,
    windowHours: 24,
    lanes: [
      {
        role: "lane",
        provider: "opengateway",
        model: "deepseek/deepseek-v4.1-flash-eco",
        started: 118,
        merged: 68,
        firstPassMerged: 34,
        ciBounced: 0,
        parked: 30,
        avgSteps: 290.7,
        avgWallMin: 59.15,
        failuresInfra: 0,
        failuresCapability: 0,
        failuresUnknown: 30,
        stepLatencyMsMedian: null,
        stallRate: 0.025,
        tokensUncachedIn: 6002270,
        tokensCachedIn: 420915200,
        tokensOut: 2466182,
        costUsd: 2.9152,
        costPricedLanes: 118,
        costUnpricedLanes: 0,
        costPricedMerged: 68,
        costPerMergedLaneUsd: 0.042871,
      },
      {
        role: "lane",
        provider: "open-design-ai",
        model: "deepseek-v4.1-flash-1214",
        started: 32,
        merged: 20,
        firstPassMerged: 2,
        ciBounced: 0,
        parked: 12,
        avgSteps: null,
        avgWallMin: 61.57,
        failuresInfra: 12,
        failuresCapability: 0,
        failuresUnknown: 0,
        stepLatencyMsMedian: null,
        stallRate: 0.188,
        tokensUncachedIn: 791857,
        tokensCachedIn: 59138234,
        tokensOut: 248952,
        costUsd: null,
        costPricedLanes: 0,
        costUnpricedLanes: 32,
        costPricedMerged: 0,
        costPerMergedLaneUsd: null,
      },
    ],
    keys: [
      { keyEnv: "OPEN_DESIGN_AI_API_KEY", account: "account-1", provider: "open-design-ai", model: "deepseek-v4.1-flash-1214", probes: 1, healthy: 0, healthyPct24h: 0, cooldowns24h: 1, mergedRowsPerKey24h: null },
      { keyEnv: "OPENGATEWAY_KEY", account: "opengateway", provider: "opengateway", model: "deepseek/deepseek-v4.1-flash-eco", probes: 1, healthy: 1, healthyPct24h: 100, cooldowns24h: 0, mergedRowsPerKey24h: 68 },
    ],
  };
  const scorecard7d = {
    ...scorecard24,
    windowHours: 168,
    lanes: [
      { ...scorecard24.lanes[0], started: 817, merged: 501, firstPassMerged: 244, parked: 290, failuresUnknown: 290, tokensUncachedIn: 485340794, tokensCachedIn: 30840838272, tokensOut: 138013964, costUsd: 40.17, costPricedLanes: 811, costUnpricedLanes: 6, costPricedMerged: 498, costPerMergedLaneUsd: 0.080663 },
      { ...scorecard24.lanes[1], started: 202, merged: 166, parked: 36, failuresInfra: 36, tokensUncachedIn: 95120000, tokensCachedIn: 7013823488, tokensOut: 29895215, costPricedLanes: 0, costUnpricedLanes: 202 },
    ],
    keys: scorecard24.keys.map((key) => key.keyEnv === "OPENGATEWAY_KEY" ? { ...key, mergedRowsPerKey24h: 501 } : key),
  };
  const scorecard30d = {
    ...scorecard7d,
    windowHours: 720,
    lanes: [
      { ...scorecard7d.lanes[0], started: 1204, merged: 731, firstPassMerged: 351, parked: 415, failuresUnknown: 415, costUsd: 58.42, costPricedLanes: 1197, costUnpricedLanes: 7, costPricedMerged: 726, costPerMergedLaneUsd: 0.080468 },
      { ...scorecard7d.lanes[1], started: 301, merged: 243, parked: 58, failuresInfra: 58, costUnpricedLanes: 301 },
    ],
    keys: scorecard24.keys.map((key) => key.keyEnv === "OPENGATEWAY_KEY" ? { ...key, mergedRowsPerKey24h: 731 } : key),
  };
  return {
    state: "ok",
    source: "supabase",
    readAt: ANSWERED,
    snapshot: {
      generated_at: ANSWERED,
      at: ANSWERED,
      vitals: {
        at: ANSWERED,
        memTotalMb: 62147,
        memAvailMb: 43114,
        memUsedMb: 19033,
        load1: 2.41,
        oomKills: 0,
        diskFreeGb: 398.6,
      },
      zones: [
        { name: "402board.com", tag: "0bf56a689b472d68debb5be91de5d38c", ok: true, status: 200, requests: 3339, bytes: 111391997 },
        { name: "402board.xyz", tag: "3ba11a2f31deda3149a980fba93dfe09", ok: true, status: 200, requests: 72, bytes: 48365 },
        { name: "intel402.xyz", tag: "d4d7d0e31a2e532b325d698e3651b055", ok: true, status: 200, requests: 411, bytes: 1566316 },
        { name: "mint402.xyz", tag: "635e040ca08daaf652ed4a2008b85750", ok: true, status: 200, requests: 695, bytes: 7529616 },
        { name: "paystage.xyz", tag: "48f1adcc5a3aac110c30180e13a977f1", ok: true, status: 200, requests: 12422, bytes: 266605241 },
        { name: "the402pump.fun", tag: "54f7f968a1774f950ba835115e86820d", ok: true, status: 200, requests: 14922, bytes: 38292166 },
        { name: "vouchguard.app", tag: "df0d1560510d923afd0e13470087b3b0", ok: false, status: 403, requests: null, bytes: null },
      ],
      alerts: [
        { key: "main-broken", message: "main is failure" },
        { key: "dave-queue", message: "30 rows are waiting on Dave (threshold 15)" },
        // TM derives one alert per stale and per missing source (`bin/lib/telemetry.mjs` computeAlerts),
        // so the fixture's alerts agree with the sources block below instead of hiding them.
        { key: "stale:loop", message: "loop is stale — 27.2h since 2026-12-17T20:00:00.000Z" },
        { key: "missing:traffic", message: "traffic has no timestamp — source missing or never written" },
      ],
      waitingOnDave: 30,
      sessions_waiting_approval: 0,
      scheduleHealth: {
        at: ANSWERED,
        targets: 14,
        unhealthy: 9,
        sources: [
          {
            sessionId: "session-45bb3f8b-7b64-42fe-9f1f-65e4db29298c",
            title: "Escalation triage",
            schedules: 9,
            healthy: false,
            kind: "provider-billing",
            detail: "402: insufficient_balance — no other Open Design account answers 200; held",
            provider: "open-design-ai2",
            lastDelivery: ANSWERED,
            awaiting: null,
          },
          {
            sessionId: "session-27459897-c12c-4cf8-83c3-452fc6a182ea",
            title: "Acceptance output every six hours",
            schedules: 8,
            healthy: true,
            kind: null,
            detail: null,
            provider: null,
            lastDelivery: ANSWERED,
            awaiting: null,
          },
          {
            sessionId: "session-7be123fc-9c53-4bb0-aeb9-33f76d1d2e6a",
            title: "Monthly x402 insights report",
            schedules: 11,
            healthy: false,
            kind: "provider-billing",
            detail: "402: insufficient_balance — held",
            provider: "open-design-ai2",
            lastDelivery: ANSWERED,
            awaiting: null,
          },
          {
            sessionId: "session-394139a0-cd53-4c11-aa6b-9282a8cbc53e",
            title: "Outreach daily scan and at most one contact",
            schedules: 1,
            healthy: null,
            kind: null,
            detail: null,
            provider: "open-design-ai2",
            lastDelivery: ANSWERED,
            awaiting: true,
          },
        ],
      },
      traffic: { ok: false, at: ANSWERED, error: "one zone fetch was refused" },
      // One of each state the alerts panel must tell apart: fresh, stale (existing but old) and missing
      // (no timestamp at all, so its age is not recorded rather than 0).
      sources: [
        { name: "board", at: ANSWERED, ageHours: 0.4, fresh: true, stale: false, missing: false },
        { name: "loop", at: "2026-12-17T20:00:00.000Z", ageHours: 27.2, fresh: false, stale: true, missing: false },
        { name: "traffic", at: null, ageHours: null, fresh: false, stale: false, missing: true },
        { name: "vitals", at: ANSWERED, ageHours: 0.4, fresh: true, stale: false, missing: false },
      ],
      loop: {
        at: ANSWERED,
        source: "loop.items",
        rows: 1359,
        states: { closed: 1047, blocked: 227, failed: 28, proposed: 5, queued: 26, pushed: 4, taken: 1, cancelled: 21 },
      },
      routerModel: {
        at: ANSWERED,
        error: null,
        chosen: [
          { role: "lane", hold: false, reason: null, account: "free", free: true, provider: "runcomputer", model: "deepseek-v4.1-flash-1214-free", modelRoute: "runcomputer/deepseek-v4.1-flash-1214-free", keyEnv: "API_RUNCOMPUTER_ID_V1" },
          { role: "rm", hold: false, reason: null, account: "free", free: true, provider: "runcomputer", model: "deepseek-v4.1-flash-1214-free", modelRoute: "runcomputer/deepseek-v4.1-flash-1214-free", keyEnv: "API_RUNCOMPUTER_ID_V1" },
          { role: "cos", hold: true, reason: "account-1 is in cooldown", account: null, free: null, provider: null, model: null, modelRoute: null, keyEnv: null },
          { role: "research", hold: true, reason: "account-1 is in cooldown", account: null, free: null, provider: null, model: null, modelRoute: null, keyEnv: null },
          { role: "review", hold: true, reason: "account-1 is in cooldown", account: null, free: null, provider: null, model: null, modelRoute: null, keyEnv: null },
        ],
        accounts: [
          { name: "account-1", provider: "open-design-ai", model: "deepseek-v4.1-flash-1214", keyEnv: "OPEN_DESIGN_AI_API_KEY", state: null, cooling: true, cooldownUntil: ANSWERED, usable: null, lastProbeAt: null, latencyMs: null, lastError: "insufficient_balance", laneOnly: null },
          { name: "opengateway", provider: "opengateway", model: "deepseek/deepseek-v4.1-flash-eco", keyEnv: "OPENGATEWAY_KEY", state: null, cooling: false, cooldownUntil: null, usable: null, lastProbeAt: null, latencyMs: null, lastError: null, laneOnly: true },
        ],
        freePool: [
          { name: "runcomputer-free", provider: "runcomputer", model: "deepseek-v4.1-flash-1214-free", keyEnv: "API_RUNCOMPUTER_ID_V1", state: "enabled", cooling: false, cooldownUntil: null, usable: true, lastProbeAt: ANSWERED, latencyMs: 5813, lastError: null, laneOnly: null },
        ],
        pool: {
          at: ANSWERED,
          counts: { live: 2, cooling: 1, removed: 1, candidates: 1 },
          rows: [
            { category: "live", kind: "account", name: "opengateway", provider: "opengateway", model: "deepseek/deepseek-v4.1-flash-eco", keyEnv: "OPENGATEWAY_KEY", state: "enabled", cooling: false, cooldownUntil: null, date: ANSWERED, limitsLine: "max concurrent not set · limits not recorded" },
            { category: "cooling", kind: "account", name: "account-1", provider: "open-design-ai", model: "deepseek-v4.1-flash-1214", keyEnv: "OPEN_DESIGN_AI_API_KEY", state: "cooling", cooling: true, cooldownUntil: ANSWERED, date: ANSWERED, limitsLine: "limits not recorded" },
            { category: "removed", kind: "free-pool", name: "runcomputer-free", provider: "runcomputer", model: "deepseek-v4.1-flash-1214-free", keyEnv: "API_RUNCOMPUTER_ID_V1", state: "removed", cooling: false, cooldownUntil: null, date: ANSWERED, limitsLine: "limits not recorded" },
            { category: "candidate", kind: "candidate", name: "candidate-new-free", provider: "runcomputer", model: "new-free", keyEnv: "NEW_RUNCOMPUTER", state: "candidate", cooling: false, cooldownUntil: null, date: ANSWERED, limitsLine: "tools yes · context 131k ok · 429 unhit (5m→6h backoff)" },
          ],
          scan: { at: ANSWERED, added: ["new-free"], removed: [] },
        },
      },
      modelRouting: {
        syncedAt: ANSWERED,
        roles: [
          { role: "cos", models: [{ provider: "open-design-ai", model: "deepseek-v4.1-flash-1214", keyEnv: "OPEN_DESIGN_AI_API_KEY" }] },
          { role: "lane", models: [
            { provider: "opengateway", model: "deepseek/deepseek-v4.1-flash-eco", keyEnv: "OPENGATEWAY_KEY" },
            { provider: "open-design-ai", model: "deepseek-v4.1-flash-1214", keyEnv: "OPEN_DESIGN2_API_KEY" },
          ] },
          { role: "review", models: [{ provider: "open-design-ai", model: "deepseek-v4.1-flash-1214", keyEnv: "OPEN_DESIGN_AI_API_KEY" }] },
        ],
      },
      modelScorecard: scorecard24,
      modelScorecards: { "24h": scorecard24, "7d": scorecard7d, "30d": scorecard30d },
      modelEndpoints: {
        at: ANSWERED,
        targets: 2,
        results: [
          { at: ANSWERED, account: "account-1", provider: "open-design-ai", model: "deepseek-v4.1-flash-1214", status: 402, ms: 418, billingReason: "insufficient_balance" },
          { at: ANSWERED, account: "opengateway", provider: "opengateway", model: "deepseek/deepseek-v4.1-flash-eco", status: 200, ms: 1281, billingReason: null },
        ],
      },
    },
  };
}

export function fixtureMachine(): MachineData {
  const missing = missingSources();
  const loopMissing = missing.has("loop");
  const telemetryManager = fixtureTelemetryManager();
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
      ? { state: "not_configured", lastTick: null, newestHour: null, generatedAt: null, sessionCount: null, hours: [] }
      : {
          state: "ok",
          lastTick: "2026-12-14T08:45:00.000Z",
          newestHour: "2026-12-14T08:00:00.000Z",
          generatedAt: "2026-12-14T08:52:00.000Z",
          sessionCount: 3,
          hours: [],
        },
    mergeHealth: fixtureMergeHealth(),
    oldestClaim: loopMissing
      ? { state: "not_configured", asOf: null, claimed: null, live: null, stale: null, cap: null, oldestMinutes: null }
      : fixtureOldestClaim(),
    telemetryManager,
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

/** The research seed manifest rows (`research_seeds`, read by `/manifest`). Not the research queue. */
export function fixtureResearchSeeds(): Seed[] {
  return SEEDS;
}

/** A loop API `/research` answer: the backlog queue, the queued subjects and the claim ledger. */
export function fixtureLoopResearch(): LoopResearchRead {
  return {
    ok: true,
    generatedAt: "2026-12-14T08:56:00.000Z",
    queue: {
      source: { name: "docs/research-backlog.md", ok: true, updatedAt: "2026-12-14T08:40:00.000Z", error: null },
      statusCounts: { answered: 148, queued: 9, unset: 3, blocked: 2, total: 162 },
      queued: [
        { id: "R170", subject: "does a second facilitator publish a settlement count?", lever: "D", gate: "none", gate_detail: "none", pickable: true },
        { id: "R171", subject: "is the merge median improving after the parallel-lane change?", lever: "R", gate: "none", gate_detail: "none", pickable: true },
        { id: "R172", subject: "which markets publish a repeat-payer count we can compare?", lever: "P", gate: "money", gate_detail: "**money** — a paid probe costs $0.002", pickable: false },
        { id: "R173", subject: "can the gateway be reached without an account?", lever: "T", gate: "external", gate_detail: "external — needs an outreach send", pickable: false },
      ],
    },
    claims: {
      source: { name: "loop.research_claims", ok: true, updatedAt: "2026-12-14T08:50:00.000Z", error: null },
      totals: { total: 47, answered: 41, open: 6, running: 2, reclaimed: 1 },
      lastClaimedAt: "2026-12-14T08:50:00.000Z",
      lastAnsweredAt: "2026-12-14T08:10:00.000Z",
      lastUpdate: "2026-12-14T08:50:00.000Z",
    },
    errors: [],
  };
}

export function fixtureResearch(window: OverviewWindow = "24h") {
  const missing = missingSources();
  if (missing.has("loop")) return buildResearch({ ok: false, reason: "not_configured" }, window, NOW);
  return buildResearch(fixtureLoopResearch(), window, NOW);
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

/**
 * The Competitors tab's fixture (#1182): a week of appended change events across all three grades,
 * including one third-party (C) membership change that must render as unverified and a long evidence
 * URL, so the lead panel can be screenshotted signed in without the private competitor tables.
 */
export function fixtureCompetitors(): CompetitorsData {
  const at = (daysAgo: number, hour = 9) =>
    new Date(Date.parse(ANSWERED) - daysAgo * 86_400_000 - (9 - hour) * 3_600_000).toISOString();
  const rows: ChangeRow[] = [
    {
      id: 1,
      competitor_id: "coinbase",
      field: "dependency",
      before: "@x402/core@2.28.0 | @x402/evm@2.28.0",
      after: "@x402/core@2.29.0 | @x402/evm@2.29.0",
      classification: "A",
      evidence_url: "https://www.coinbase.com/developer-platform/products/x402",
      snapshot_sha: "a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f90",
      seen_at: at(1),
    },
    {
      id: 2,
      competitor_id: "cdp-facilitator",
      field: "changelog",
      before: "2026-12-08 · support for Base mainnet batching",
      after: "2026-12-12 · support for Base mainnet batching; x402 v2 challenge header",
      classification: "A",
      evidence_url: "https://docs.cdp.coinbase.com/x402/changelog",
      snapshot_sha: "b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f90a1",
      seen_at: at(2),
    },
    {
      id: 3,
      competitor_id: "coinbase",
      field: "pricing",
      before: "$0.01 per call",
      after: "$0.02 per call",
      classification: "B",
      evidence_url: "https://www.coinbase.com/developer-platform/products/x402",
      snapshot_sha: "c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2",
      seen_at: at(3),
    },
    {
      id: 4,
      competitor_id: "ax1-console",
      field: "endpoints",
      before: "/api/search | /api/fetch",
      after: "/api/search | /api/fetch | /api/x402/catalog",
      classification: "B",
      evidence_url: "https://ax1-new.vercel.app/",
      snapshot_sha: "d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3",
      seen_at: at(4),
    },
    {
      id: 5,
      competitor_id: "foundation-circle",
      field: "membership:Circle",
      before: "not listed",
      after: "listed",
      classification: "C",
      evidence_url:
        "https://www.linuxfoundation.org/press/linux-foundation-announces-operational-launch-of-x402-foundation-to-standardize-internet-native-payments-for-ai-agents-and-applications",
      snapshot_sha: "e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4",
      seen_at: at(5),
    },
    {
      id: 6,
      competitor_id: "x402-trust",
      field: "spec",
      before: "x402 protocol specification draft 1",
      after: "x402 protocol specification draft 2",
      classification: "B",
      evidence_url: "https://x402trust.example/spec",
      snapshot_sha: "f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5",
      seen_at: at(6),
    },
  ];
  return {
    feed: { state: "ok", value: rows },
    snapshots: { state: "ok", value: { count: 27, asOf: at(0, 6) } },
    readAt: ANSWERED,
  };
}
