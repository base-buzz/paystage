#!/usr/bin/env node
/**
 * #1328 — the admin_daily writer CLI's contract: UTC day arithmetic, the current-day-only rule,
 * the RPC payloads, and an exit code that fails loudly when the table/RPC or read-back fails.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  CAPTURE_RPC,
  TRAFFIC_RPC,
  addUtcDays,
  buildDayReadRequest,
  buildRpcRequest,
  isUtcDay,
  resolveArgs,
  run,
  summariseRows,
  supabaseConfig,
  utcDay,
} from "./admin-daily.mjs";

const NOW = Date.parse("2026-12-15T20:00:00.000Z");
const ENV = { SUPABASE_URL: "https://example.supabase.co/", SUPABASE_SERVICE_ROLE_KEY: "service-key" };

test("UTC day helpers reject impossible dates and cross month boundaries", () => {
  assert.equal(utcDay(NOW), "2026-12-15");
  assert.equal(isUtcDay("2026-12-15"), true);
  assert.equal(isUtcDay("2026-02-30"), false);
  assert.equal(isUtcDay("2026-2-3"), false);
  assert.equal(addUtcDays("2026-12-01", -1), "2026-11-30");
  assert.equal(addUtcDays("2026-12-31", 1), "2027-01-01");
});

test("no flags snapshots the current UTC day", () => {
  assert.deepEqual(resolveArgs([], NOW), { help: false, mode: "capture", day: "2026-12-15" });
  assert.deepEqual(resolveArgs(["--day", "2026-12-15"], NOW), { help: false, mode: "capture", day: "2026-12-15" });
});

test("a historical day is refused for the snapshot, because today's state cannot stand in for it", () => {
  assert.throws(() => resolveArgs(["--day", "2026-12-14"], NOW), /cannot be reconstructed for a past day/);
});

test("--traffic-days backfills an inclusive UTC range ending today", () => {
  assert.deepEqual(resolveArgs(["--traffic-days", "7"], NOW), {
    help: false,
    mode: "traffic",
    from: "2026-12-09",
    to: "2026-12-15",
    days: 7,
  });
  assert.throws(() => resolveArgs(["--traffic-days", "0"], NOW), /whole number 1\.\.90/);
  assert.throws(() => resolveArgs(["--traffic-days", "91"], NOW), /whole number 1\.\.90/);
  assert.throws(() => resolveArgs(["--bogus"], NOW), /unknown argument/);
});

test("missing Supabase config names the variable instead of attempting a request", async () => {
  assert.deepEqual(supabaseConfig({}), { ok: false, reason: "SUPABASE_URL is not set (run under /work/ops/bin/with-secret supabase)" });
  assert.match(supabaseConfig({ SUPABASE_URL: "https://x" }).reason, /SUPABASE_SERVICE_ROLE_KEY/);
  const result = await run([], { now: NOW, env: {}, fetchImpl: () => assert.fail("must not fetch") });
  assert.equal(result.ok, false);
  assert.equal(result.exitCode, 1);
  assert.match(result.message, /SUPABASE_URL is not set/);
});

test("the RPC request carries the service key, the function name and the day body", () => {
  const config = supabaseConfig(ENV);
  assert.equal(config.ok, true);
  const request = buildRpcRequest(config, CAPTURE_RPC, { p_day: "2026-12-15" });
  assert.equal(request.url, "https://example.supabase.co/rest/v1/rpc/admin_daily_capture");
  assert.equal(request.init.method, "POST");
  assert.equal(request.init.headers.apikey, "service-key");
  assert.equal(request.init.headers.Authorization, "Bearer service-key");
  assert.equal(request.init.body, JSON.stringify({ p_day: "2026-12-15" }));
  const read = buildDayReadRequest(config, "2026-12-15");
  assert.match(read.url, /\/rest\/v1\/admin_daily\?select=day,metric,value,captured_at&day=eq\.2026-12-15/);
});

test("a successful capture calls the RPC and reads the day's rows back", async () => {
  const calls = [];
  const rows = [
    { day: "2026-12-15", metric: "queue.state.queued", value: 2 },
    { day: "2026-12-15", metric: "queue.state.taken", value: 22 },
    { day: "2026-12-15", metric: "queue.oldest_claim_minutes", value: 118.1 },
    { day: "2026-12-15", metric: "property.traffic.paystage.xyz", value: 877 },
    { day: "2026-12-15", metric: "property.traffic.intel402.xyz", value: 11 },
  ];
  const fetchImpl = async (url, init) => {
    calls.push({ url, init });
    return new Response(JSON.stringify(url.includes("/rpc/") ? 14 : rows), { status: 200 });
  };
  const result = await run([], { now: NOW, env: ENV, fetchImpl, log: () => {} });
  assert.equal(result.ok, true);
  assert.equal(result.exitCode, 0);
  assert.equal(calls.length, 2);
  assert.match(calls[0].url, /\/rpc\/admin_daily_capture$/);
  assert.deepEqual(JSON.parse(calls[0].init.body), { p_day: "2026-12-15" });
  assert.match(result.message, /2026-12-15 · 5 row\(s\) · queue states 2 · oldest claim 1 · property traffic 2/);
});

test("a missing table/function or an empty read-back fails loudly", async () => {
  const denied = await run([], {
    now: NOW,
    env: ENV,
    fetchImpl: async () => new Response('{"code":"PGRST202","message":"Could not find the function"}', { status: 404 }),
  });
  assert.equal(denied.ok, false);
  assert.equal(denied.exitCode, 1);
  assert.match(denied.message, /HTTP 404/);
  assert.match(denied.message, /admin_daily\.sql/);

  const empty = await run([], {
    now: NOW,
    env: ENV,
    fetchImpl: async (url) => new Response(JSON.stringify(url.includes("/rpc/") ? 0 : []), { status: 200 }),
  });
  assert.equal(empty.ok, false);
  assert.match(empty.message, /has no rows in admin_daily/);
});

test("traffic backfill sends the date range to the traffic RPC and reports the rows touched", async () => {
  let seenBody = null;
  const result = await run(["--traffic-days", "7"], {
    now: NOW,
    env: ENV,
    log: () => {},
    fetchImpl: async (url, init) => {
      assert.match(url, new RegExp(`/rpc/${TRAFFIC_RPC}$`));
      seenBody = JSON.parse(init.body);
      return new Response(JSON.stringify(42), { status: 200 });
    },
  });
  assert.equal(result.ok, true);
  assert.deepEqual(seenBody, { p_from: "2026-12-09", p_to: "2026-12-15" });
  assert.match(result.message, /2026-12-09\.\.2026-12-15 \(7 day\(s\), 42 row\(s\) touched\)/);
});

test("summariseRows counts each metric family without guessing an unknown one", () => {
  const summary = summariseRows([
    { day: "2026-12-15", metric: "queue.state.queued" },
    { day: "2026-12-15", metric: "queue.state.taken" },
    { day: "2026-12-15", metric: "queue.oldest_claim_minutes" },
    { day: "2026-12-15", metric: "property.traffic.paystage.xyz" },
    { day: "2026-12-15", metric: "something.else" },
  ]);
  assert.equal(summary.rows, 5);
  assert.deepEqual(summary.days, ["2026-12-15"]);
  assert.deepEqual(summary.byFamily, { queueStates: 2, oldestClaimAge: 1, propertyTraffic: 1, other: 1 });
});
