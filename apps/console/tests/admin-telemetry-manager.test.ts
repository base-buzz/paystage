import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Every reader reaches `server-only` through the Supabase helper. No test here opens a socket.
vi.mock("server-only", () => ({}));

const { selectRowsStrict } = vi.hoisted(() => ({ selectRowsStrict: vi.fn() }));
vi.mock("@/lib/supabase", () => ({ selectRowsStrict }));

import { MachineView } from "@/components/admin/tabs/MachineTab";
import { fixtureMachine, fixtureTelemetryManager } from "@/lib/admin-fixtures";
import type { OverviewWindow } from "@/lib/admin-overview";
import {
  TELEMETRY_MANAGER_TABLE,
  parseTelemetryManagerSnapshot,
  readTelemetryManager,
  telemetryManagerFailureSentence,
  type TelemetryManagerRead,
} from "@/lib/admin-telemetry-manager";

const ANSWERED = "2026-12-18T01:02:23.890Z";

const ORIGINAL_LOOP_URL = process.env.LOOP_API_URL;
const ORIGINAL_LOOP_TOKEN = process.env.LOOP_API_TOKEN;

function stubFetch(response: { ok?: boolean; status?: number; body?: unknown; reject?: boolean }) {
  const mock = vi.fn(async () => {
    if (response.reject) throw new Error("connection refused");
    return {
      ok: response.ok ?? true,
      status: response.status ?? 200,
      json: async () => response.body,
    };
  });
  vi.stubGlobal("fetch", mock);
  return mock;
}

beforeEach(() => {
  selectRowsStrict.mockReset();
  selectRowsStrict.mockResolvedValue({ ok: false, reason: "not_configured" });
  delete process.env.LOOP_API_URL;
  delete process.env.LOOP_API_TOKEN;
});

afterEach(() => {
  vi.unstubAllGlobals();
  if (ORIGINAL_LOOP_URL === undefined) delete process.env.LOOP_API_URL;
  else process.env.LOOP_API_URL = ORIGINAL_LOOP_URL;
  if (ORIGINAL_LOOP_TOKEN === undefined) delete process.env.LOOP_API_TOKEN;
  else process.env.LOOP_API_TOKEN = ORIGINAL_LOOP_TOKEN;
});

describe("the TM snapshot parser keeps absence null and measured zero as zero", () => {
  it("keeps a measured zero (OOM kills, approvals, requests, alerts [])", () => {
    const snap = parseTelemetryManagerSnapshot({
      generated_at: ANSWERED,
      at: ANSWERED,
      vitals: { at: ANSWERED, memTotalMb: 62147, memAvailMb: 43114, memUsedMb: 19033, load1: 0, oomKills: 0, diskFreeGb: 398.6 },
      zones: [
        { name: "402board.com", ok: true, status: 200, requests: 0, bytes: 0 },
        { name: "paystage.xyz", ok: true, status: 200, requests: 12422, bytes: 266605241 },
      ],
      alerts: [],
      waitingOnDave: 0,
      sessions_waiting_approval: 0,
      scheduleHealth: { at: ANSWERED, targets: 14, unhealthy: 0, sources: [] },
      traffic: { ok: true, at: ANSWERED, error: null },
    });
    expect(snap).not.toBeNull();
    expect(snap!.vitals.oomKills).toBe(0);
    expect(snap!.vitals.load1).toBe(0);
    expect(snap!.zones![0].requests).toBe(0);
    expect(snap!.alerts).toEqual([]);
    expect(snap!.waitingOnDave).toBe(0);
    expect(snap!.sessions_waiting_approval).toBe(0);
    expect(snap!.scheduleHealth!.unhealthy).toBe(0);
    expect(snap!.scheduleHealth!.sources).toEqual([]);
  });

  it("parses the live router choice and free pool; absence is null", () => {
    const snap = parseTelemetryManagerSnapshot({
      generated_at: ANSWERED,
      routerModel: {
        at: ANSWERED,
        error: null,
        chosen: { lane: { hold: false, account: "free", free: true, provider: "runcomputer", model: "deepseek-v4.1-flash-1214-free", modelRoute: "runcomputer/deepseek-v4.1-flash-1214-free", keyEnv: "API_RUNCOMPUTER_ID_V1" }, cos: { hold: true, reason: "account-1 is in cooldown" } },
        accounts: [{ name: "account-1", provider: "open-design-ai", model: "deepseek-v4.1-flash-1214", keyEnv: "OPEN_DESIGN_AI_API_KEY", cooling: true, cooldownUntil: ANSWERED }],
        freePool: [{ name: "runcomputer-free", provider: "runcomputer", model: "deepseek-v4.1-flash-1214-free", keyEnv: "API_RUNCOMPUTER_ID_V1", state: "enabled", cooling: false, usable: true, latencyMs: 5813 }],
      },
    });
    const rm = snap!.routerModel!;
    expect(rm.chosen).toEqual([
      expect.objectContaining({ role: "lane", hold: false, modelRoute: "runcomputer/deepseek-v4.1-flash-1214-free", free: true }),
      expect.objectContaining({ role: "cos", hold: true, reason: "account-1 is in cooldown" }),
    ]);
    expect(rm.accounts![0]).toMatchObject({ name: "account-1", cooling: true });
    expect(rm.freePool![0]).toMatchObject({ name: "runcomputer-free", usable: true, latencyMs: 5813 });
    expect(rm.pool).toBeNull();
    expect(parseTelemetryManagerSnapshot({ generated_at: ANSWERED })!.routerModel).toBeNull();
  });

  it("parses the model pool status rows with a date and limits line; absence is null", () => {
    const snap = parseTelemetryManagerSnapshot({
      generated_at: ANSWERED,
      routerModel: {
        at: ANSWERED,
        error: null,
        chosen: null,
        accounts: null,
        freePool: null,
        pool: {
          at: "2026-12-25T03:00:00.000Z",
          counts: { live: 1, cooling: 1, removed: 1, candidates: 1 },
          rows: [
            { category: "live", kind: "account", name: "opengateway", provider: "opengateway", model: "m", keyEnv: "OPENGATEWAY_KEY", state: "enabled", cooling: false, cooldownUntil: null, date: ANSWERED, limitsLine: "limits not recorded" },
            { category: "cooling", kind: "account", name: "account-1", provider: "open-design-ai", model: "m2", keyEnv: "OPEN_DESIGN_AI_API_KEY", state: "cooling", cooling: true, cooldownUntil: ANSWERED, date: ANSWERED, limitsLine: "limits not recorded" },
            { category: "removed", kind: "free-pool", name: "runcomputer-free", provider: "runcomputer", model: "m3", keyEnv: "NEW_RUNCOMPUTER", state: "removed", cooling: false, cooldownUntil: null, date: ANSWERED, limitsLine: "limits not recorded" },
            { category: "candidate", kind: "candidate", name: "candidate-new-free", provider: "runcomputer", model: "new-free", keyEnv: "NEW_RUNCOMPUTER", state: "candidate", cooling: false, cooldownUntil: null, date: ANSWERED, limitsLine: "tools yes · context 131k ok · 429 unhit (5m→6h backoff)" },
          ],
          scan: { at: "2026-12-25T03:00:00.000Z", added: ["new-free"], removed: [] },
        },
      },
    });
    const pool = snap!.routerModel!.pool!;
    expect(pool.at).toBe("2026-12-25T03:00:00.000Z");
    expect(pool.counts).toEqual({ live: 1, cooling: 1, removed: 1, candidates: 1 });
    expect(pool.rows).toHaveLength(4);
    expect(pool.rows!.find((r) => r.category === "candidate")).toMatchObject({ name: "candidate-new-free", model: "new-free", limitsLine: "tools yes · context 131k ok · 429 unhit (5m→6h backoff)" });
    expect(pool.scan).toEqual({ at: "2026-12-25T03:00:00.000Z", added: ["new-free"], removed: [] });
    const missing = parseTelemetryManagerSnapshot({ generated_at: ANSWERED, routerModel: { at: ANSWERED, error: null } })!;
    expect(missing.routerModel!.pool).toBeNull();
  });

  it("parses the model routing, scorecard and endpoint fields, keeping absence null", () => {
    const snap = parseTelemetryManagerSnapshot({
      generated_at: ANSWERED,
      modelRouting: { synced_at: ANSWERED, roles: { lane: [{ provider: "opengateway", model: "m", key_env: "OPENGATEWAY_KEY" }] } },
      modelScorecard: {
        at: ANSWERED,
        window_hours: 24,
        lanes: [{ role: "lane", provider: "opengateway", model: "m", started: 10, merged: 6, first_pass_merged: 3, parked: 4, failures: { infra: 1, capability: 2, unknown: 1 }, avg_wall_min: 10.5, stall_rate: 0.1, tokens_uncached_in: 1200, tokens_cached_in: 3400, tokens_out: 560, cost_usd: 0.0012, cost_priced_lanes: 10, cost_unpriced_lanes: 0, cost_priced_merged: 6, cost_per_merged_lane_usd: 0.0002 }],
        keys: [{ key_env: "OPENGATEWAY_KEY", healthy_pct_24h: 100, cooldowns_24h: 0, merged_rows_per_key_24h: 6 }],
      },
      modelScorecards: {
        "24h": { at: ANSWERED, window_hours: 24, lanes: [] },
        "7d": { at: ANSWERED, window_hours: 168, lanes: [{ role: "lane", provider: "opengateway", model: "m", started: 77, merged: 44, cost_usd: 2.2, cost_per_merged_lane_usd: 0.05 }] },
      },
      modelEndpoints: { at: ANSWERED, targets: 1, results: [{ at: ANSWERED, account: "opengateway", model: "m", status: 200, ms: 900 }] },
    });
    expect(snap!.modelRouting!.roles).toEqual([{ role: "lane", models: [{ provider: "opengateway", model: "m", keyEnv: "OPENGATEWAY_KEY" }] }]);
    expect(snap!.modelScorecard!.lanes![0]).toMatchObject({ started: 10, merged: 6, firstPassMerged: 3, parked: 4, failuresInfra: 1, failuresCapability: 2, failuresUnknown: 1, avgWallMin: 10.5, stallRate: 0.1, stepLatencyMsMedian: null, tokensUncachedIn: 1200, tokensCachedIn: 3400, tokensOut: 560, costUsd: 0.0012, costPricedLanes: 10, costUnpricedLanes: 0, costPricedMerged: 6, costPerMergedLaneUsd: 0.0002 });
    expect(snap!.modelScorecards!["7d"]!.windowHours).toBe(168);
    expect(snap!.modelScorecards!["7d"]!.lanes![0]).toMatchObject({ started: 77, merged: 44, costPerMergedLaneUsd: 0.05 });
    expect(snap!.modelScorecards!["30d"]).toBeNull();
    expect(snap!.modelScorecard!.keys![0]).toMatchObject({ keyEnv: "OPENGATEWAY_KEY", healthyPct24h: 100, cooldowns24h: 0, mergedRowsPerKey24h: 6 });
    expect(snap!.modelEndpoints!.results![0]).toMatchObject({ account: "opengateway", status: 200, ms: 900, billingReason: null });
    const empty = parseTelemetryManagerSnapshot({ generated_at: ANSWERED });
    expect(empty!.modelRouting).toBeNull();
    expect(empty!.modelScorecard).toBeNull();
    expect(empty!.modelScorecards).toBeNull();
    expect(empty!.modelEndpoints).toBeNull();
  });

  it("makes every absent field null, never 0", () => {
    const snap = parseTelemetryManagerSnapshot({ generated_at: ANSWERED });
    expect(snap).not.toBeNull();
    expect(snap!.vitals).toEqual({
      at: null,
      memTotalMb: null,
      memAvailMb: null,
      memUsedMb: null,
      load1: null,
      oomKills: null,
      diskFreeGb: null,
    });
    expect(snap!.zones).toBeNull();
    expect(snap!.alerts).toBeNull();
    expect(snap!.waitingOnDave).toBeNull();
    expect(snap!.sessions_waiting_approval).toBeNull();
    expect(snap!.scheduleHealth).toBeNull();
    expect(snap!.traffic).toBeNull();
    expect(parseTelemetryManagerSnapshot(null)).toBeNull();
  });

  it("treats a failed Cloudflare zone as absence (null), not zero traffic, but keeps a successful zero zone", () => {
    const snap = parseTelemetryManagerSnapshot({
      at: ANSWERED,
      zones: [
        { name: "402board.com", ok: true, status: 200, requests: 0, bytes: 0 },
        { name: "paystage.xyz", ok: false, status: 403, requests: 0, bytes: 0 },
        { name: "vouchguard.app", ok: true, status: 200, requests: null, bytes: null },
      ],
    });
    expect(snap!.zones![0].requests).toBe(0);
    expect(snap!.zones![1].requests).toBeNull();
    expect(snap!.zones![1].bytes).toBeNull();
    expect(snap!.zones![2].requests).toBeNull();
  });

  it("parses the raw latest.json shape (metrics.vitals/traffic/humanQueue) without turning absence into zero", () => {
    const raw = {
      at: ANSWERED,
      generator: "bin/telemetry-manager.mjs",
      sources: { board: { at: ANSWERED } },
      metrics: {
        humanQueue: { total: 196, sections: { identity: 15, money: 15 }, waitingOnDave: 30 },
        sessions_waiting_approval: 0,
        vitals: { at: ANSWERED, memTotalMb: 62147, memAvailMb: 43114, memUsedMb: 19033, load1: 2.41, oomKills: 0, diskFreeGb: 398.6 },
        traffic: {
          ok: false,
          at: ANSWERED,
          error: "CF_TELEMETRY is not set",
          zones: [{ name: "402board.com", ok: false, status: 403, requests: 0, bytes: 0 }],
        },
      },
      alerts: [{ key: "main-broken", message: "main is failure" }],
      scheduleHealth: null,
    };
    const snap = parseTelemetryManagerSnapshot(raw);
    expect(snap!.at).toBe(ANSWERED);
    expect(snap!.waitingOnDave).toBe(30);
    expect(snap!.sessions_waiting_approval).toBe(0);
    expect(snap!.zones![0].requests).toBeNull();
    expect(snap!.alerts).toEqual([{ key: "main-broken", message: "main is failure" }]);
    expect(snap!.scheduleHealth).toBeNull();
    expect(snap!.traffic).toEqual({ ok: false, at: ANSWERED, error: "CF_TELEMETRY is not set" });
  });

  it("parses source freshness: a missing source keeps at/age null, a stale one keeps its age, and the block absent is null", () => {
    const snap = parseTelemetryManagerSnapshot({
      at: ANSWERED,
      sources: {
        board: { at: ANSWERED, ageHours: 0.4, fresh: true, stale: false, missing: false },
        loop: { at: "2026-12-17T20:00:00.000Z", ageHours: 27.2, fresh: false, stale: true, missing: false },
        traffic: { at: null, ageHours: null, fresh: false, stale: false, missing: true },
      },
    });
    expect(snap!.sources!.map((row) => row.name)).toEqual(["board", "loop", "traffic"]);
    expect(snap!.sources![0]).toMatchObject({ name: "board", fresh: true, stale: false, missing: false, ageHours: 0.4 });
    expect(snap!.sources![1]).toMatchObject({ name: "loop", stale: true, ageHours: 27.2 });
    expect(snap!.sources![2]).toMatchObject({ name: "traffic", at: null, ageHours: null, missing: true });
    // a measured zero age stays 0; absence of the whole block is null, and an empty block is []
    expect(parseTelemetryManagerSnapshot({ sources: { board: { at: ANSWERED, ageHours: 0 } } })!.sources![0].ageHours).toBe(0);
    expect(parseTelemetryManagerSnapshot({ generated_at: ANSWERED })!.sources).toBeNull();
    expect(parseTelemetryManagerSnapshot({ sources: {} })!.sources).toEqual([]);
  });
});

describe("the live read path says which source answered and never invents an empty snapshot", () => {
  it("prefers the Supabase admin_telemetry_snapshot singleton row", async () => {
    selectRowsStrict.mockResolvedValue({
      ok: true,
      rows: [
        {
          id: 1,
          generated_at: ANSWERED,
          snapshot: { generated_at: ANSWERED, at: ANSWERED, vitals: { memUsedMb: 19033, oomKills: 0 }, waitingOnDave: 30, alerts: [] },
        },
      ],
    });
    const read = await readTelemetryManager();
    expect(selectRowsStrict).toHaveBeenCalledWith(
      TELEMETRY_MANAGER_TABLE,
      expect.stringContaining("id=eq.1"),
    );
    expect(read.state).toBe("ok");
    if (read.state !== "ok") return;
    expect(read.source).toBe("supabase");
    expect(read.snapshot.vitals.memUsedMb).toBe(19033);
    expect(read.snapshot.alerts).toEqual([]);
  });

  it("maps a missing snapshot table (404) to not_recorded, not an empty snapshot", async () => {
    selectRowsStrict.mockResolvedValue({ ok: false, reason: "unreachable", status: 404 });
    const read = await readTelemetryManager();
    expect(read).toEqual({ state: "not_recorded", snapshot: null });
    expect(telemetryManagerFailureSentence("not_recorded")).toContain("No Telemetry Manager snapshot has been recorded");
  });

  it("falls back to the loop API /telemetry-manager when the snapshot table is absent", async () => {
    process.env.LOOP_API_URL = "http://loop.test";
    process.env.LOOP_API_TOKEN = "test-token";
    selectRowsStrict.mockResolvedValue({ ok: false, reason: "unreachable", status: 404 });
    const fetchMock = stubFetch({
      body: {
        generated_at: ANSWERED,
        at: ANSWERED,
        vitals: { at: ANSWERED, memUsedMb: 19033, oomKills: 0 },
        alerts: [{ key: "dave-queue", message: "30 rows are waiting on Dave (threshold 15)" }],
        waitingOnDave: 30,
        scheduleHealth: { at: ANSWERED, targets: 14, unhealthy: 9, sources: [] },
      },
    });
    const read = await readTelemetryManager();
    expect(fetchMock).toHaveBeenCalledWith(
      "http://loop.test/telemetry-manager",
      expect.objectContaining({ headers: expect.objectContaining({ Authorization: "Bearer test-token" }) }),
    );
    expect(read.state).toBe("ok");
    if (read.state !== "ok") return;
    expect(read.source).toBe("loop");
    expect(read.snapshot.waitingOnDave).toBe(30);
  });

  it("names a refused loop token and an unanswered loop API as failures, not zero snapshots", async () => {
    process.env.LOOP_API_URL = "http://loop.test";
    process.env.LOOP_API_TOKEN = "test-token";
    stubFetch({ status: 403, body: { error: "unauthorised" } });
    expect(await readTelemetryManager()).toEqual({ state: "forbidden", snapshot: null });

    stubFetch({ reject: true });
    expect(await readTelemetryManager()).toEqual({ state: "unreachable", snapshot: null });
  });

  it("returns no_service_key when Supabase is configured without a service key and no loop API is set", async () => {
    selectRowsStrict.mockResolvedValue({ ok: false, reason: "no_service_key" });
    expect(await readTelemetryManager()).toEqual({ state: "no_service_key", snapshot: null });
    expect(telemetryManagerFailureSentence("no_service_key")).toContain("SUPABASE_SERVICE_ROLE_KEY");
  });
});

function renderTelemetry(telemetry: TelemetryManagerRead, window?: OverviewWindow): string {
  return renderToStaticMarkup(createElement(MachineView, { data: { ...fixtureMachine(), telemetryManager: telemetry }, window }));
}

describe("the Machine tab renders the TM snapshot", () => {
  const markup = renderTelemetry(fixtureTelemetryManager());

  it("shows host vitals with measured zeros kept as zero", () => {
    expect(markup).toContain('data-panel="machine-tm-vitals"');
    expect(markup).toContain('data-value="19,033 MB"');
    expect(markup).toContain('data-value="43,114 MB"');
    expect(markup).toContain('data-value="398.6 GB"');
    expect(markup).toContain('data-value="2.41"');
    expect(markup).toContain('data-value="0"');
    expect(markup).toContain('data-count-state="zero"');
    expect(markup).toContain("data-value=\"62,147 MB\"");
    expect(markup).toContain("memory total");
  });

  it("shows per-zone 24h requests and a failed zone as not recorded", () => {
    expect(markup).toContain('data-panel="machine-tm-traffic"');
    expect(markup).toContain('data-tm-zone="paystage.xyz"');
    expect(markup).toContain("12,422");
    const failed = markup.split('data-tm-zone="vouchguard.app"')[1]?.split("</tr>")[0] ?? "";
    expect(failed).toContain("not recorded");
    expect(failed).not.toContain('data-value="0"');
  });

  it("shows the current alert set (main-broken, dave-queue), including the stale and missing source alerts", () => {
    expect(markup).toContain('data-panel="machine-tm-alerts"');
    expect(markup).toContain('data-tm-alert="main-broken"');
    expect(markup).toContain('data-tm-alert="dave-queue"');
    expect(markup).toContain('data-tm-alert="stale:loop"');
    expect(markup).toContain('data-tm-alert="missing:traffic"');
    expect(markup).toContain("30 rows are waiting on Dave");
  });

  it("shows each source as fresh, stale or missing, and a missing source's age as not recorded", () => {
    expect(markup).toContain('data-panel="machine-tm-alerts"');
    expect(markup).toContain('data-tm-source="board" data-source-state="fresh"');
    expect(markup).toContain('data-tm-source="loop" data-source-state="stale"');
    expect(markup).toContain('data-tm-source="traffic" data-source-state="missing"');
    const missing = markup.split('data-tm-source="traffic"')[1]?.split("</tr>")[0] ?? "";
    expect(missing).toContain("not recorded");
    expect(missing).not.toContain(">0<");
    const stale = markup.split('data-tm-source="loop"')[1]?.split("</tr>")[0] ?? "";
    expect(stale).toContain("27.2h");
    // the as-of time is read in NZ time with the full ISO kept in the title, never a raw token in the cell
    expect(stale).toContain('title="2026-12-17T20:00:00.000Z"');
    expect(stale).not.toContain(">2026-12-17T20:00:00.000Z<");
  });

  it("shows waiting-on-Dave, stalled approvals and schedule health", () => {
    expect(markup).toContain('data-panel="machine-tm-dave"');
    expect(markup).toContain('data-value="30"');
    expect(markup).toContain('data-panel="machine-tm-schedule"');
    expect(markup).toContain('data-value="9"');
    expect(markup).toContain('data-value="14"');
    expect(markup).toContain('data-enum="status" data-enum-value="unhealthy"');
    expect(markup).toContain('data-enum="status" data-enum-value="healthy"');
    expect(markup).toContain('data-enum="status" data-enum-value="unknown"');
    expect(markup).toContain("402: insufficient_balance");
  });

  it("shows what each role chooses now and the endpoints behind it", () => {
    expect(markup).toContain('data-tm-router-role="lane"');
    expect(markup).toContain("runcomputer/deepseek-v4.1-flash-1214-free");
    expect(markup).toContain('data-tm-router-endpoint="free:runcomputer-free"');
    expect(markup).toContain("hold — account-1 is in cooldown");
  });

  it("shows the model router preferences, the 24h scorecard and the endpoint probes", () => {
    expect(markup).toContain('data-panel="machine-tm-model-router"');
    expect(markup).toContain('data-panel="machine-tm-model-pool"');
    expect(markup).toContain('data-tm-pool-row="live"');
    expect(markup).toContain('data-tm-pool-row="cooling"');
    expect(markup).toContain('data-tm-pool-row="removed"');
    expect(markup).toContain('data-tm-pool-row="candidate"');
    expect(markup).toContain("tools yes · context 131k ok · 429 unhit (5m→6h backoff)");
    expect(markup).toContain('data-tm-routing-role="lane"');
    expect(markup).toContain("OPENGATEWAY_KEY");
    expect(markup).toContain('data-panel="machine-tm-model-scorecard"');
    expect(markup).toContain('data-tm-scorecard-route="opengateway/deepseek/deepseek-v4.1-flash-eco"');
    expect(markup).toContain('data-tm-scorecard-key="OPENGATEWAY_KEY"');
    expect(markup).toContain("100.0%");
    expect(markup).toContain('data-panel="machine-tm-model-endpoints"');
    expect(markup).toContain('data-tm-endpoint="account-1"');
    expect(markup).toContain("insufficient_balance");
    // a null median is shown as not recorded, never 0
    const route = markup.split('data-tm-scorecard-route="opengateway/deepseek/deepseek-v4.1-flash-eco"')[1]?.split("</tr>")[0] ?? "";
    expect(route).toContain("not recorded");
    expect(route).toContain("$0.0429");
    expect(route).toContain("6M / 420.9M / 2.5M");
  });

  it("renders the scorecard for the chosen page window (7d/30d) and shows an unpriced route as not recorded", () => {
    const seven = renderTelemetry(fixtureTelemetryManager(), "7d");
    expect(seven).toContain("Model scorecard (7d)");
    expect(seven).toContain("model-scorecard-7d.json");
    expect(seven).toContain('data-window="168h"');
    const eco7 = seven.split('data-tm-scorecard-route="opengateway/deepseek/deepseek-v4.1-flash-eco"')[1]?.split("</tr>")[0] ?? "";
    expect(eco7).toContain("817");
    expect(eco7).toContain("$0.0807");
    const open7 = seven.split('data-tm-scorecard-route="open-design-ai/deepseek-v4.1-flash-1214"')[1]?.split("</tr>")[0] ?? "";
    expect(open7).toContain("not recorded");
    const thirty = renderTelemetry(fixtureTelemetryManager(), "30d");
    expect(thirty).toContain("Model scorecard (30d)");
    expect(thirty).toContain('data-window="720h"');
    expect(thirty).toContain("1,204");
  });

  it("every TM figure sits in a panel carrying as-of, window and n", () => {
    const chunks = markup.split(/<section\b/).slice(1);
    const tmFigures = chunks.filter((chunk) => chunk.includes("machine-tm-"));
    expect(tmFigures.length).toBeGreaterThanOrEqual(5);
    for (const chunk of tmFigures) {
      if (!chunk.includes("data-figure")) continue;
      expect(chunk).toContain("data-panel=");
      expect(chunk).toMatch(/data-as-of="20/);
      expect(chunk).toMatch(/data-window="[^"]+"/);
      expect(chunk).toMatch(/data-n="[^"]+"/);
    }
  });
});

describe("missing TM fields render not recorded, never zero", () => {
  it("an ok snapshot with every field absent shows not recorded in each panel and no measured zero", () => {
    const missingSnapshot = parseTelemetryManagerSnapshot({ generated_at: ANSWERED })!;
    const markup = renderTelemetry({ state: "ok", source: "supabase", readAt: ANSWERED, snapshot: missingSnapshot });
    expect(markup).toContain('data-panel="machine-tm-vitals"');
    expect(markup).toContain("not recorded");
    expect(markup).toContain("The current alert set was not recorded");
    expect(markup).toContain("Source freshness was not recorded");
    expect(markup).toContain("Per-zone traffic was not recorded");
    expect(markup).toContain("Schedule health was not recorded");
    expect(markup).toContain("Model pool status was not recorded");
    expect(markup).not.toContain('data-value="0"');
    expect(markup).not.toContain('data-count-state="zero"');
  });

  it("distinguishes an empty alert array (measured zero) from an unrecorded alert set (null)", () => {
    const emptyAlerts = {
      ...fixtureTelemetryManager(),
    } as Extract<TelemetryManagerRead, { state: "ok" }>;
    emptyAlerts.snapshot.alerts = [];
    const emptyMarkup = renderTelemetry(emptyAlerts);
    expect(emptyMarkup).toContain("No current alerts (measured zero)");
    expect(emptyMarkup).not.toContain("The current alert set was not recorded");

    const nullAlerts = {
      ...fixtureTelemetryManager(),
    } as Extract<TelemetryManagerRead, { state: "ok" }>;
    nullAlerts.snapshot.alerts = null;
    const nullMarkup = renderTelemetry(nullAlerts);
    expect(nullMarkup).toContain("The current alert set was not recorded");
    expect(nullMarkup).not.toContain("No current alerts (measured zero)");
  });

  it("a missing live path is one absence banner and no TM panels", () => {
    const markup = renderTelemetry({ state: "not_recorded", snapshot: null });
    expect(markup).toContain("Telemetry Manager · telemetry/latest.json + schedule-health.json");
    expect(markup).toContain("No Telemetry Manager snapshot has been recorded");
    expect(markup).not.toContain('data-panel="machine-tm-');
  });
});
