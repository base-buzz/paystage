#!/usr/bin/env node
/**
 * The spend ledger's negative tests (#1224).
 *
 * A guard that has only ever passed is an assumption. Each case below breaks exactly one promised property — the
 * window, the zero-vs-null rule, the computed usd, the pulse total, the reconciliation — and asserts the check notices.
 * The clean case runs too, so a broken reader or a stale fixture fails here first.
 *
 *   node --test bin/spend-ledger.test.mjs
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";

import {
  DEFAULT_MODELS_URL,
  comparePulse,
  computeUsd,
  makeRow,
  parsePulseUsd,
  providerTotal,
  pulseLine,
  reconcile,
  summarize,
  validateRow,
  windowFromPricing,
} from "./lib/spend-ledger.mjs";

const CHECKER = resolve(import.meta.dirname, "check-spend-ledger.mjs");

const WINDOW = {
  source: "LIST",
  discount_percent: null,
  until: null,
  rates: { prompt: 0.0000005, completion: 0.000003, input_cache_read: 0.00000005 },
  list: { prompt: 0.0000005, completion: 0.000003, input_cache_read: 0.00000005 },
  read_at: "2026-12-14T06:00:00Z",
  source_url: DEFAULT_MODELS_URL,
};

const USAGE = { prompt_tokens: 1000, completion_tokens: 100, prompt_tokens_details: { cached_tokens: 0 } };

function validRow(overrides = {}) {
  return {
    at: "2026-12-14T06:00:01Z",
    model: "google/gemini-3-flash-preview",
    provider: "opengateway",
    window: WINDOW,
    prompt_tokens: 1000,
    completion_tokens: 100,
    cached_tokens: 0,
    usd: 0.0008,
    caller: "research",
    call_id: "test-call",
    repo: "paystage",
    ...overrides,
  };
}

function withLedger(rows, fn) {
  const dir = mkdtempSync(join(tmpdir(), "spend-ledger-"));
  const path = join(dir, "spend.jsonl");
  writeFileSync(path, rows.map((row) => (typeof row === "string" ? row : JSON.stringify(row))).join("\n") + "\n");
  try {
    return fn(path);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function check(args) {
  return spawnSync(process.execPath, [CHECKER, ...args], { encoding: "utf8", timeout: 30_000 });
}

/* ── the arithmetic and the window ─────────────────────────────────────────────────────────── */

test("usd is computed from the response's own tokens and the window's own rates", () => {
  const priced = computeUsd(USAGE, WINDOW);
  assert.equal(priced.usd, 0.0008);
  assert.equal(priced.unpriced, null);
});

test("cached prompt tokens are priced at the cache rate", () => {
  const priced = computeUsd(
    { prompt_tokens: 100, completion_tokens: 10, prompt_tokens_details: { cached_tokens: 40 } },
    { source: "LIST", rates: { prompt: 0.000001, completion: 0.000002, input_cache_read: 0.0000001 } },
  );
  assert.equal(priced.usd, 0.000084);
});

test("an unknown rate is null with a reason, never zero", () => {
  const priced = computeUsd(USAGE, { source: "UNKNOWN", rates: null });
  assert.equal(priced.usd, null);
  assert.match(priced.unpriced, /not a live priced window/);
});

test("a live window with no rates is unpriced", () => {
  const priced = computeUsd(USAGE, { source: "LIST", rates: null });
  assert.equal(priced.usd, null);
  assert.match(priced.unpriced, /no per-token rates/);
});

test("a started next window is the live window, not the expired one", () => {
  const pricing = {
    prompt: "0.00000015",
    completion: "0.0000005",
    source: "SCHEDULE_FIXED",
    until: "2026-12-14T15:00:00Z",
    next: {
      at: "2026-12-14T15:00:00Z",
      until: "2026-12-15T01:00:00Z",
      prompt: "0.000000045",
      completion: "0.00000015",
      input_cache_read: "0.000000009",
      discount_percent: "70",
      source: "SCHEDULE_FIXED",
    },
  };
  const window = windowFromPricing(pricing, { at: "2026-12-14T16:00:00Z" });
  assert.equal(window.source, "SCHEDULE_FIXED");
  assert.equal(window.rates.prompt, 0.000000045);
  assert.equal(window.discount_percent, 70);
  assert.equal(window.until, "2026-12-15T01:00:00Z");
});

test("an expired window with no successor is recorded as EXPIRED and cannot be priced", () => {
  const window = windowFromPricing(
    { prompt: "0.0000005", completion: "0.000003", source: "SCHEDULE_FIXED", until: "2026-12-14T05:00:00Z" },
    { at: "2026-12-14T06:00:00Z" },
  );
  assert.equal(window.source, "EXPIRED");
  const priced = computeUsd(USAGE, window);
  assert.equal(priced.usd, null);
  assert.match(priced.unpriced, /not a live priced window/);
});

/* ── the row rules ─────────────────────────────────────────────────────────────────────────── */

test("a valid row passes", () => {
  assert.deepEqual(validateRow(validRow()), []);
});

test("a row with no window fails", () => {
  const row = validRow();
  delete row.window;
  assert.match(validateRow(row).join("\n"), /window is missing/);
});

test("a zero with an unknown window fails as a zero that should be null", () => {
  const row = validRow({ usd: 0, window: { ...WINDOW, source: "UNKNOWN", rates: null } });
  assert.match(validateRow(row).join("\n"), /unknown or expired window must be unpriced/);
});

test("a zero that the window prices above zero fails", () => {
  const row = validRow({ usd: 0 });
  assert.match(validateRow(row).join("\n"), /a zero that should be null or priced/);
});

test("a null usd without an unpriced reason fails", () => {
  const row = validRow({ usd: null });
  assert.match(validateRow(row).join("\n"), /no unpriced reason/);
});

test("a null usd with a live priced window and tokens fails; it should have been computed", () => {
  const row = validRow({ usd: null, unpriced: "I did not feel like pricing it" });
  assert.match(validateRow(row).join("\n"), /compute it or say why it cannot be priced/);
});

test("a valid unpriced row passes", () => {
  const row = validRow({
    usd: null,
    unpriced: "the catalogue has no rate for this model",
    window: { ...WINDOW, source: "UNKNOWN", rates: null },
  });
  assert.deepEqual(validateRow(row), []);
});

test("a usd that disagrees with the window fails", () => {
  assert.match(validateRow(validRow({ usd: 0.0007 })).join("\n"), /disagrees with the computed/);
});

test("a row without a call id fails", () => {
  assert.match(validateRow(validRow({ call_id: "" })).join("\n"), /call_id is missing/);
});

test("a row without a caller fails", () => {
  assert.match(validateRow(validRow({ caller: "someone" })).join("\n"), /caller/);
});

test("the provider's own usage.cost is recorded and preferred over our arithmetic", () => {
  const row = makeRow({
    at: "2026-12-14T06:00:01Z",
    model: "google/gemini-3-flash-preview",
    usage: { ...USAGE, cost: 0.0008 },
    window: WINDOW,
    caller: "research",
    callId: "test-call",
  });
  assert.equal(row.usd, 0.0008);
  assert.equal(row.provider_usd, 0.0008);
  assert.equal(row.computed_usd, 0.0008);
  assert.deepEqual(validateRow(row), []);
});

test("a usd that does not equal the provider's own cost fails", () => {
  const row = validRow({ provider_usd: 0.00081, computed_usd: 0.0008, usd: 0.0008 });
  assert.match(validateRow(row).join("\n"), /does not equal the provider's own cost/);
});

test("a window whose arithmetic disagrees with the provider's cost by more than 5% fails", () => {
  const row = validRow({ provider_usd: 0.001, computed_usd: 0.0008, usd: 0.001 });
  assert.match(validateRow(row).join("\n"), /disagrees with the provider's own cost/);
});

test("a provider-priced row may carry an unknown catalogue window when it says why", () => {
  const row = validRow({
    usd: 0.0008,
    provider_usd: 0.0008,
    window: { ...WINDOW, source: "UNKNOWN", rates: null },
    pricing_note: "the catalogue had no window; the provider's usage.cost was used",
  });
  assert.deepEqual(validateRow(row), []);
});

test("providerTotal is complete only when every row carries the provider's cost", () => {
  const withCost = validRow({ provider_usd: 0.0008, computed_usd: 0.0008 });
  const without = validRow({ call_id: "no-provider-cost" });
  assert.equal(providerTotal([withCost], { since: "2026-12-14T00:00:00Z" }).complete, true);
  assert.equal(providerTotal([withCost, without], { since: "2026-12-14T00:00:00Z" }).complete, false);
  assert.equal(providerTotal([withCost, without], { since: "2026-12-14T00:00:00Z" }).provided, 1);
});

/* ── the pulse ─────────────────────────────────────────────────────────────────────────────── */

test("the pulse line carries the total, the priced/unpriced split and the cap percentage", () => {
  const row = makeRow({ at: "2026-12-14T06:00:01Z", model: "google/gemini-3-flash-preview", usage: USAGE, window: WINDOW, caller: "research", callId: "test-call" });
  const summary = summarize([row], { now: "2026-12-14T07:00:00Z", capUsd: 20, exists: true });
  assert.equal(summary.usd, 0.0008);
  assert.match(summary.line, /^Spend: \$0\.0008 today \(1 priced of 1 calls, 0 unpriced\) · cap \$20\/mo \(0%\)$/);
  assert.equal(parsePulseUsd(summary.line).usd, 0.0008);
});

test("the cap does not get mistaken for the total", () => {
  assert.equal(parsePulseUsd("Spend: n/a (no spend ledger) · cap $20/mo").usd, null);
  assert.equal(parsePulseUsd("Spend: $0.0008 today (1 priced of 1 calls, 0 unpriced) · cap $20/mo (0%)").usd, 0.0008);
});

test("a pulse that reports a different day total fails", () => {
  const row = makeRow({ at: "2026-12-14T06:00:01Z", model: "google/gemini-3-flash-preview", usage: USAGE, window: WINDOW, caller: "research", callId: "test-call" });
  const summary = summarize([row], { now: "2026-12-14T07:00:00Z", capUsd: 20, exists: true });
  assert.match(comparePulse(summary, "Spend: $0.01 today (1 priced of 1 calls, 0 unpriced) · cap $20/mo (0.1%)").join("\n"), /pulse reports/);
  assert.deepEqual(comparePulse(summary, summary.line), []);
});

test("a pulse that drops the cap percentage fails", () => {
  const row = makeRow({ at: "2026-12-14T06:00:01Z", model: "google/gemini-3-flash-preview", usage: USAGE, window: WINDOW, caller: "research", callId: "test-call" });
  const summary = summarize([row], { now: "2026-12-14T07:00:00Z", capUsd: 20, exists: true });
  assert.match(comparePulse(summary, "Spend: $0.0008 today").join("\n"), /cap/);
});

test("an unpriced-only day prints unknown rather than $0.00", () => {
  const row = validRow({ usd: null, unpriced: "no rate", window: { ...WINDOW, source: "UNKNOWN", rates: null } });
  const summary = summarize([row], { now: "2026-12-14T07:00:00Z", capUsd: 20, exists: true });
  assert.match(summary.line, /^Spend: unknown today \(0 priced of 1 calls, 1 unpriced\)/);
});

/* ── reconciliation ─────────────────────────────────────────────────────────────────────────── */

test("a ledger within 5% of the provider reconciles", () => {
  const rows = [validRow({ usd: 0.0008 })];
  const out = reconcile({ rows, since: "2026-12-14T00:00:00Z", providerUsd: 0.00082 });
  assert.equal(out.ok, true);
  assert.ok(out.diff_pct < 5);
});

test("a ledger more than 5% from the provider fails with both numbers", () => {
  const rows = [validRow({ usd: 0.0008 })];
  const out = reconcile({ rows, since: "2026-12-14T00:00:00Z", providerUsd: 0.001 });
  assert.equal(out.ok, false);
  assert.match(out.reason, /ledger \$0\.0008 vs provider \$0\.001/);
});

/* ── the CLI ───────────────────────────────────────────────────────────────────────────────── */

test("the check passes a clean ledger", () => {
  withLedger([validRow()], (ledger) => {
    const result = check(["--ledger", ledger, "--no-scan-callers", "--now", "2026-12-14T07:00:00Z"]);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /spend-ledger: clean/);
  });
});

test("the check fails a row missing its window", () => {
  const row = validRow();
  delete row.window;
  withLedger([row], (ledger) => {
    const result = check(["--ledger", ledger, "--no-scan-callers", "--no-pulse"]);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /window is missing/);
    assert.match(result.stderr, /1 violation/);
  });
});

test("the check fails a zero that should be null", () => {
  const row = validRow({ usd: 0, window: { ...WINDOW, source: "UNKNOWN", rates: null } });
  withLedger([row], (ledger) => {
    const result = check(["--ledger", ledger, "--no-scan-callers", "--no-pulse"]);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /unknown or expired window must be unpriced/);
  });
});

test("the check fails a day total that disagrees with the pulse", () => {
  withLedger([validRow()], (ledger) => {
    const result = check([
      "--ledger",
      ledger,
      "--no-scan-callers",
      "--now",
      "2026-12-14T07:00:00Z",
      "--pulse",
      "Spend: $0.02 today (1 priced of 1 calls, 0 unpriced) · cap $20/mo (0.1%)",
    ]);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /pulse reports/);
  });
});

test("the check passes when the pulse agrees", () => {
  withLedger([validRow()], (ledger) => {
    const result = check([
      "--ledger",
      ledger,
      "--no-scan-callers",
      "--now",
      "2026-12-14T07:00:00Z",
      "--pulse",
      "Spend: $0.0008 today (1 priced of 1 calls, 0 unpriced) · cap $20/mo (0%)",
    ]);
    assert.equal(result.status, 0, result.stderr);
  });
});

test("the check fails a malformed JSON line", () => {
  withLedger(["{not json}"], (ledger) => {
    const result = check(["--ledger", ledger, "--no-scan-callers", "--no-pulse"]);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /invalid JSON/);
  });
});

test("the check's own self-test passes", () => {
  const result = check(["--self-test"]);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /self-test: 11 pass, 0 fail/);
});
