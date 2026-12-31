import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import {
  classifyFailureReason,
  readLaneLog,
  buildScoreboard,
  summarizeDeepSeekDirect,
  formatText,
  formatSubject,
  sendReport,
  providerFromEvidence,
  DEEPSEEK_DIRECT_BUDGET_START,
} from "./loop-throughput.mjs";

test("classifyFailureReason maps the scoreboard buckets", () => {
  assert.equal(classifyFailureReason("429: rate_limit_error"), "429");
  assert.equal(classifyFailureReason("Holiday DeepSeek concurrent request limit reached"), "429");
  assert.equal(classifyFailureReason("origin/main conflict — needs-rebase"), "collect refused");
  assert.equal(classifyFailureReason("propose refused: no RESULT.txt"), "collect refused");
  assert.equal(classifyFailureReason("ci-failed (local gate: ci-local failed: check-claims.mjs)"), "gate failed");
  assert.equal(classifyFailureReason("ci-failed (local gate: ci-local failed: x — timed out (SIGTERM))"), "gate failed");
  assert.equal(classifyFailureReason("ETIMEDOUT from model call"), "timeout");
  assert.equal(classifyFailureReason("lane killed by watchdog (SIGTERM)"), "killed");
  assert.equal(classifyFailureReason("402 insufficient balance"), "other");
  assert.equal(classifyFailureReason(""), "other");
});

test("readLaneLog sums DSH and OpenAI usage and reads the terminal failure", () => {
  const dsh = [
    JSON.stringify({ type: "status", phase: "step_end", turn: 1, step: 1, usage: { inputTokens: 100, cacheReadTokens: 1000, outputTokens: 20 } }),
    JSON.stringify({ type: "status", phase: "step_end", turn: 1, step: 2, usage: { inputTokens: 50, cacheReadTokens: 2000, outputTokens: 30 } }),
    JSON.stringify({ type: "final", reason: { kind: "completed" } }),
  ].join("\n");
  const parsed = readLaneLog(dsh);
  assert.equal(parsed.steps, 2);
  assert.deepEqual(parsed.tokens, { uncached_in: 150, cached_in: 3000, out: 50, total: 3200 });
  assert.equal(parsed.failure, null);

  const openai = [
    JSON.stringify({ type: "status", phase: "step_end", usage: { prompt_tokens: 1000, completion_tokens: 100, prompt_tokens_details: { cached_tokens: 400 } } }),
  ].join("\n");
  assert.deepEqual(readLaneLog(openai).tokens, { uncached_in: 600, cached_in: 400, out: 100, total: 1100 });

  const errored = [
    JSON.stringify({ type: "status", phase: "step_end", usage: { inputTokens: 10, outputTokens: 5 } }),
    JSON.stringify({ type: "final", reason: { kind: "error", error: { message: "429: rate limit" } } }),
  ].join("\n");
  assert.equal(readLaneLog(errored).failure.category, "429");

  const resumed = [
    JSON.stringify({ type: "final", reason: { kind: "error", error: { message: "429: rate limit" } } }),
    JSON.stringify({ type: "final", reason: { kind: "completed" } }),
  ].join("\n");
  assert.equal(readLaneLog(resumed).failure, null);

  assert.equal(readLaneLog(JSON.stringify({ type: "thinking", text: "no usage" })).tokens, null);
});

test("providerFromEvidence takes the route provider and falls back to route_account", () => {
  assert.equal(providerFromEvidence({ model_route: "runcomputer/deepseek-v4.1-flash-1214-holiday" }), "runcomputer");
  assert.equal(providerFromEvidence({ route_account: "account-2" }, { "account-2": { provider: "open-design-ai" } }), "open-design-ai");
  assert.equal(providerFromEvidence({}), "unknown");
});

test("buildScoreboard counts starts, dedupes retried logs, and groups failures by provider", () => {
  const T = (min) => new Date(Date.UTC(2026, 11, 31, 1, min, 0)).toISOString();
  const events = [
    { id: 1, at: T(1), kind: "lane_spawn", row_id: 1, outcome: "spawned", evidence: {} },
    { id: 2, at: T(1), kind: "lane_spawn", row_id: 1, outcome: "started", evidence: { model_route: "runcomputer/m", output_log: "/log1" } },
    { id: 3, at: T(10), kind: "lane_spawn", row_id: 1, outcome: "started", evidence: { model_route: "runcomputer/m", output_log: "/log1" } },
    { id: 4, at: T(2), kind: "lane_spawn", row_id: 2, outcome: "started", evidence: { model_route: "opengateway/m", output_log: "/log2" } },
    { id: 5, at: T(20), kind: "transition", row_id: 1, outcome: "proposed", to_state: "proposed", evidence: {} },
    { id: 6, at: T(21), kind: "transition", row_id: 2, outcome: "proposed", to_state: "proposed", evidence: {} },
    { id: 7, at: T(30), kind: "transition", row_id: 1, outcome: "closed", to_state: "closed", evidence: {} },
    { id: 8, at: T(40), kind: "lane_collect", row_id: 2, outcome: "needs_rebase", reason: "needs-rebase", evidence: { outcome: "needs-rebase" } },
    { id: 9, at: T(50), kind: "tick", row_id: 1, outcome: "ci-failed", reason: "ci-failed (local gate: ci-local failed: check-claims.mjs)", evidence: {} },
    { id: 10, at: T(50), kind: "transition", row_id: 1, outcome: "failed", reason: "auto-merge: ci-failed (local gate: ci-local failed: check-claims.mjs)", evidence: {} },
    { id: 11, at: T(51), kind: "transition", row_id: 2, outcome: "failed", reason: "timed out waiting for model", evidence: {} },
    { id: 12, at: T(52), kind: "lane_spawn", row_id: 3, outcome: "dead", reason: "lane died without a commit", evidence: {} },
  ];
  const providerEvents = [
    { kind: "lane_spawn", outcome: "started", row_id: 3, at: T(-30), evidence: { model_route: "open-design-ai3/m" } },
  ];
  const logs = {
    "/log1": [
      JSON.stringify({ type: "status", phase: "step_end", usage: { inputTokens: 60, cacheReadTokens: 40, outputTokens: 10 } }),
      JSON.stringify({ type: "final", reason: { kind: "error", error: { message: "429: rate limit" } } }),
    ].join("\n"),
    "/log2": [
      JSON.stringify({ type: "status", phase: "step_end", usage: { inputTokens: 30, cacheReadTokens: 20, outputTokens: 5 } }),
      JSON.stringify({ type: "final", reason: { kind: "completed" } }),
    ].join("\n"),
  };
  const report = buildScoreboard({
    events,
    providerEvents,
    readLog: (path) => logs[path] ?? null,
    spend: { since_budget_start_usd: "10.5", since_budget_start_rows: 3, since_budget_start_unpriced: 0, all_time_usd: "166.37", all_time_rows: 10, all_time_unpriced: 0 },
    now: Date.parse(T(60)),
    hours: 1,
  });
  assert.equal(report.lane_starts, 3);
  assert.equal(report.lane_start_rows, 2);
  assert.equal(report.lane_logs, 2);
  assert.equal(report.tokens.total, 165);
  assert.equal(report.tokens.logs_read, 2);
  assert.equal(report.rows_proposed, 2);
  assert.equal(report.rows_merged, 1);
  assert.equal(report.tokens_per_merged_row, 165);
  const byProvider = Object.fromEntries(report.failures_by_provider.map((p) => [p.provider, p]));
  assert.equal(byProvider.runcomputer.total, 2);
  assert.deepEqual(byProvider.runcomputer.reasons, [{ reason: "429", count: 1 }, { reason: "gate failed", count: 1 }]);
  assert.equal(byProvider.opengateway.total, 2);
  assert.deepEqual(byProvider.opengateway.reasons, [{ reason: "collect refused", count: 1 }, { reason: "timeout", count: 1 }]);
  assert.equal(byProvider["open-design-ai3"].total, 1);
  assert.equal(byProvider["open-design-ai3"].reasons[0].reason, "killed");
  assert.equal(report.deepseek_direct.status, "ok");
  assert.equal(report.deepseek_direct.all_time_usd, 166.37);
});

test("buildScoreboard treats a missing log as incomplete, not a silent zero", () => {
  const T = new Date("2026-12-31T01:30:00Z").toISOString();
  const report = buildScoreboard({
    events: [
      { id: 1, at: T, kind: "lane_spawn", row_id: 1, outcome: "started", evidence: { model_route: "runcomputer/m", output_log: "/missing" } },
      { id: 2, at: T, kind: "transition", row_id: 1, outcome: "closed", to_state: "closed", evidence: {} },
    ],
    providerEvents: [],
    readLog: () => null,
    now: Date.parse("2026-12-31T02:00:00Z"),
    hours: 1,
  });
  assert.equal(report.tokens.complete, false);
  assert.equal(report.tokens.logs_missing, 1);
  assert.equal(report.tokens_per_merged_row, null);
});

test("summarizeDeepSeekDirect enforces the USD 200 cap and USD 180 stop threshold", () => {
  const ok = summarizeDeepSeekDirect({ since_budget_start_usd: "12.5", since_budget_start_rows: 2, since_budget_start_unpriced: 0, all_time_usd: "166.37", all_time_rows: 100, all_time_unpriced: 0 });
  assert.equal(ok.cap_usd, 200);
  assert.equal(ok.warn_usd, 180);
  assert.equal(ok.budget_start, DEEPSEEK_DIRECT_BUDGET_START);
  assert.equal(ok.status, "ok");
  assert.equal(ok.pct_of_cap, 6.3);
  assert.equal(ok.remaining_to_warn_usd, 167.5);

  const stop = summarizeDeepSeekDirect({ since_budget_start_usd: "180.01", since_budget_start_rows: 10, since_budget_start_unpriced: 0 });
  assert.equal(stop.status, "stop");
  assert.match(stop.warning, /^STOP: DeepSeek Direct spend \$180\.01/);
  assert.match(stop.warning, /email gb before going further/);

  const unknown = summarizeDeepSeekDirect({ since_budget_start_usd: null, since_budget_start_rows: 2, since_budget_start_unpriced: 2 });
  assert.equal(unknown.status, "unknown");
  assert.equal(unknown.spend_usd, null);
  assert.equal(unknown.complete, false);

  const zero = summarizeDeepSeekDirect({ since_budget_start_usd: null, since_budget_start_rows: 0, since_budget_start_unpriced: 0 });
  assert.equal(zero.spend_usd, 0);
  assert.equal(zero.status, "ok");
});

test("formatText and formatSubject carry every required scoreboard field", () => {
  const report = buildScoreboard({
    events: [],
    providerEvents: [],
    readLog: () => null,
    spend: { since_budget_start_usd: "185", since_budget_start_rows: 1, since_budget_start_unpriced: 0, all_time_usd: "166.37", all_time_rows: 1, all_time_unpriced: 0 },
    now: Date.parse("2026-12-31T02:00:00Z"),
    hours: 1,
  });
  const text = formatText(report);
  for (const label of ["lane starts:", "tokens:", "rows proposed:", "rows merged:", "tokens per merged row:", "failures by provider:", "DeepSeek Direct spend:", "STOP: DeepSeek Direct spend"]) {
    assert.ok(text.includes(label), `missing ${label}`);
  }
  assert.match(formatSubject(report), /RecordSeal loop scoreboard .* — 0 starts · 0 merged · n\/a tok\/merged \[STOP DeepSeek Direct cap\]/);
});

test("sendReport calls the ops-run gb notifier with the subject and body on stdin", () => {
  const tmpBase = join(process.cwd(), ".tmp");
  mkdirSync(tmpBase, { recursive: true });
  const dir = mkdtempSync(join(tmpBase, "loop-throughput-test-"));
  try {
    mkdirSync(join(dir, "bin"), { recursive: true });
    writeFileSync(join(dir, "bin", "gb-notify.mjs"), "// fixture\n");
    let captured = null;
    const result = sendReport({
      subject: "subject line",
      body: "body text\n",
      opsRoot: dir,
      exec: (cmd, args, opts) => { captured = { cmd, args, opts }; return "gb-notify: sent\n"; },
    });
    assert.equal(result.ok, true);
    assert.equal(captured.cmd, process.execPath);
    assert.ok(captured.args[0].endsWith("/bin/gb-notify.mjs"));
    assert.deepEqual(captured.args.slice(1), ["--kind", "report", "--subject", "subject line"]);
    assert.equal(captured.opts.input, "body text\n");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
