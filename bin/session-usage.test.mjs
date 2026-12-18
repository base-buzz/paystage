/**
 * The session-usage reader, materializer and coverage check (#1109).
 *
 * Fixtures are committed session logs: `good` has one usage event per call, `bad` has the
 * model calls but no usage event, `partial` covers only one of two calls, and `inline` is a
 * log whose harness already wrote the `usage` event itself. The tests pin the failure the
 * row exists to catch — a session that logs model calls but no usage for them.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import * as zlib from "node:zlib";

import {
  USAGE_LOG_NAME,
  checkSessions,
  extractSessionUsage,
  findSessionLogs,
  normalizeUsage,
  parseSessionEvents,
  readSession,
  summarizeUsage,
  utcDay,
  writeUsageLog,
} from "./lib/session-usage.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const FIXTURES = join(HERE, "fixtures", "session-usage");
const GOOD = join(FIXTURES, "good");
const BAD = join(FIXTURES, "bad");
const PARTIAL = join(FIXTURES, "partial");
const INLINE = join(FIXTURES, "inline");
const DAY = "2026-12-14";

const tempDirs = [];
function tempDir() {
  const dir = mkdtempSync(join(tmpdir(), "paystage-session-usage-"));
  tempDirs.push(dir);
  return dir;
}

after(() => {
  for (const dir of tempDirs) rmSync(dir, { recursive: true, force: true });
});

function eventsOf(path) {
  return parseSessionEvents(readFileSync(path, "utf8"), path);
}

describe("normalizeUsage", () => {
  test("sums uncached input, cache read and cache write into prompt_tokens", () => {
    assert.deepEqual(normalizeUsage({ inputTokens: 1000, outputTokens: 100, totalTokens: 1600, cacheReadTokens: 500 }), {
      prompt_tokens: 1500,
      prompt_cache_hit_tokens: 500,
      prompt_cache_write_tokens: 0,
      completion_tokens: 100,
      total_tokens: 1600,
    });
  });

  test("does not double-count a provider whose inputTokens already includes the cache", () => {
    // totalTokens == input + output is the tell that input is the whole prompt.
    assert.deepEqual(normalizeUsage({ inputTokens: 1500, outputTokens: 100, totalTokens: 1600, cacheReadTokens: 500 }), {
      prompt_tokens: 1500,
      prompt_cache_hit_tokens: 500,
      prompt_cache_write_tokens: 0,
      completion_tokens: 100,
      total_tokens: 1600,
    });
  });

  test("rejects a block with no output count rather than inventing zero", () => {
    assert.equal(normalizeUsage({ inputTokens: 5 }), null);
    assert.equal(normalizeUsage(null), null);
  });
});

describe("extractSessionUsage", () => {
  test("one usage event per model call, with the provider's numbers and step latency", () => {
    const path = join(GOOD, "--demo--", "session-fixture-aaa", "session.v4.jsonl");
    const session = readSession(path);
    assert.equal(session.calls.length, 2);
    assert.equal(session.usage.length, 2);
    assert.equal(session.missing.length, 0);

    const [first, second] = session.usage;
    assert.deepEqual(
      {
        type: first.type,
        session: first.session,
        seq: first.seq,
        turn: first.turn,
        step: first.step,
        provider: first.provider,
        model: first.model,
        prompt_tokens: first.prompt_tokens,
        prompt_cache_hit_tokens: first.prompt_cache_hit_tokens,
        prompt_cache_write_tokens: first.prompt_cache_write_tokens,
        completion_tokens: first.completion_tokens,
        total_tokens: first.total_tokens,
        latency_ms: first.latency_ms,
        first_token_ms: first.first_token_ms,
      },
      {
        type: "usage",
        session: "session-fixture-aaa",
        seq: 2,
        turn: 1,
        step: 1,
        provider: "opengateway",
        model: "deepseek/deepseek-v4.1-flash-eco",
        prompt_tokens: 1500,
        prompt_cache_hit_tokens: 500,
        prompt_cache_write_tokens: 0,
        completion_tokens: 100,
        total_tokens: 1600,
        latency_ms: 2500,
        first_token_ms: 1200,
      },
    );
    assert.equal(second.seq, 5);
    assert.equal(second.prompt_tokens, 2000);
    assert.equal(second.prompt_cache_hit_tokens, 0);
  });

  test("a model call with no usage block is reported as missing, not as a zero record", () => {
    const events = [
      { type: "session", id: "session-no-usage", version: 4 },
      { type: "step/start", seq: 1, time: 1000, data: { turn: 1, step: 1 } },
      {
        type: "assistant/message",
        seq: 2,
        time: 2000,
        data: {
          turn: 1,
          step: 1,
          message: { role: "assistant", content: [], source: { kind: "model", provider: "opengateway", model: "m" } },
        },
      },
    ];
    const session = extractSessionUsage(events, { session: "session-no-usage" });
    assert.equal(session.calls.length, 1);
    assert.equal(session.usage.length, 0);
    assert.equal(session.missing.length, 1);
  });

  test("a call whose message carries usage still derives an event; the check requires it materialized", () => {
    const events = eventsOf(join(BAD, "--demo--", "session-fixture-aaa", "session.v4.jsonl"));
    const session = extractSessionUsage(events, { session: "session-fixture-aaa" });
    assert.equal(session.calls.length, 2);
    assert.equal(session.usage.length, 2);
    assert.equal(session.missing.length, 0);
  });

  test("an inline usage event from a future harness covers its call", () => {
    const session = readSession(join(INLINE, "--demo--", "session-fixture-ccc", "session.v4.jsonl"));
    assert.equal(session.calls.length, 1);
    assert.equal(session.inline.length, 1);
    assert.equal(session.usage.length, 1);
    assert.equal(session.usage[0].seq, 2);
  });

  test("an inline usage event with the documented top-level record shape covers its call", () => {
    const events = [
      { type: "session", id: "session-top-level-inline", version: 4 },
      { type: "step/start", seq: 1, time: 1000, data: { turn: 1, step: 1 } },
      {
        type: "assistant/message",
        seq: 2,
        time: 2000,
        data: {
          turn: 1,
          step: 1,
          message: { role: "assistant", content: [], source: { kind: "model", provider: "opengateway", model: "m" } },
          usage: { inputTokens: 100, outputTokens: 10, totalTokens: 160, cacheReadTokens: 50 },
        },
      },
      {
        type: "usage",
        v: 1,
        at: "2026-12-14T01:00:02.000Z",
        session: "session-top-level-inline",
        seq: 2,
        turn: 1,
        step: 1,
        provider: "opengateway",
        model: "m",
        prompt_tokens: 150,
        prompt_cache_hit_tokens: 50,
        prompt_cache_write_tokens: 0,
        completion_tokens: 10,
        total_tokens: 160,
        latency_ms: 1000,
        first_token_ms: null,
      },
    ];
    const session = extractSessionUsage(events, { session: "session-top-level-inline" });
    assert.equal(session.inline.length, 1);
    assert.equal(session.usage.length, 1);
    assert.equal(session.usage[0].seq, 2);
    assert.equal(session.usage[0].prompt_tokens, 150);
    assert.equal(session.usage[0].latency_ms, 1000);

    const work = tempDir();
    const dir = join(work, "session-top-level-inline");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "session.v4.jsonl"), events.map((event) => JSON.stringify(event)).join("\n") + "\n");
    const checked = checkSessions(work);
    assert.deepEqual(checked.problems, []);
    assert.equal(checked.usageEvents, 1);
  });
});

describe("summarizeUsage", () => {
  test("totals a day's prompt, cache hit, completion and cache share", () => {
    const records = findSessionLogs(GOOD).flatMap((path) => readSession(path).usage);
    const summary = summarizeUsage(records.filter((record) => utcDay(record) === DAY));
    assert.equal(summary.calls, 3);
    assert.equal(summary.sessions, 2);
    assert.equal(summary.prompt_tokens, 3850);
    assert.equal(summary.prompt_cache_hit_tokens, 500);
    assert.equal(summary.prompt_cache_write_tokens, 50);
    assert.equal(summary.completion_tokens, 350);
    assert.equal(summary.total_tokens, 4200);
    assert.equal(summary.cache_share_pct, (500 / 3850) * 100);
    assert.equal(summary.average_latency_ms, 2500);
  });

  test("uses the UTC day, not the local day", () => {
    assert.equal(utcDay({ at: "2026-12-14T23:59:59.999Z" }), "2026-12-14");
    assert.equal(utcDay({ at: "2026-12-15T00:00:00.000Z" }), "2026-12-15");
    assert.equal(utcDay({ at: "not-a-date" }), null);
  });
});

describe("materialize a session usage log", () => {
  test("write, read back, and a check that passes only after the write", () => {
    const work = tempDir();
    const dir = join(work, "--demo--", "session-fixture-aaa");
    const path = join(dir, "session.v4.jsonl");
    const source = join(BAD, "--demo--", "session-fixture-aaa", "session.v4.jsonl");
    // Copy the source under the same relative session directory.
    mkdirSync(dir, { recursive: true });
    copyFileSync(source, path);

    const beforeCheck = checkSessions(work);
    assert.equal(beforeCheck.modelCalls, 2);
    assert.equal(beforeCheck.usageEvents, 0);
    assert.ok(beforeCheck.problems.some((problem) => problem.includes("no usage event")));

    const written = writeUsageLog(dir, readSession(path).usage);
    assert.equal(written, join(dir, USAGE_LOG_NAME));
    assert.ok(existsSync(written));

    const afterCheck = checkSessions(work);
    assert.equal(afterCheck.modelCalls, 2);
    assert.equal(afterCheck.usageEvents, 2);
    assert.deepEqual(afterCheck.problems, []);
  });

  test("a partially materialized session still fails the check, naming the uncovered call", () => {
    const result = checkSessions(PARTIAL);
    assert.equal(result.modelCalls, 2);
    assert.equal(result.usageEvents, 1);
    assert.equal(result.problems.length, 1);
    assert.match(result.problems[0], /seq 5/);
    assert.match(result.problems[0], /no usage event/);
  });
});

describe("the check verifies a usage event, not just its presence", () => {
  test("a tampered token count fails against the assistant message", () => {
    const work = tempDir();
    const dir = join(work, "--demo--", "session-fixture-aaa");
    mkdirSync(dir, { recursive: true });
    copyFileSync(join(GOOD, "--demo--", "session-fixture-aaa", "session.v4.jsonl"), join(dir, "session.v4.jsonl"));
    const companion = readFileSync(join(GOOD, "--demo--", "session-fixture-aaa", USAGE_LOG_NAME), "utf8")
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line));
    companion[0].prompt_tokens += 1;
    writeFileSync(join(dir, USAGE_LOG_NAME), companion.map((record) => JSON.stringify(record)).join("\n") + "\n");

    const result = checkSessions(work);
    assert.equal(result.problems.length, 1);
    assert.match(result.problems[0], /prompt_tokens 1501 disagrees with the assistant message 1500/);
  });

  test("an identical inline event and companion count once", () => {
    const work = tempDir();
    const dir = join(work, "--demo--", "session-fixture-ccc");
    mkdirSync(dir, { recursive: true });
    copyFileSync(join(INLINE, "--demo--", "session-fixture-ccc", "session.v4.jsonl"), join(dir, "session.v4.jsonl"));
    writeUsageLog(dir, readSession(join(dir, "session.v4.jsonl")).usage);

    const result = checkSessions(work);
    assert.deepEqual(result.problems, []);
    assert.equal(result.usageEvents, 1);
  });

  test("a second event for the same seq is a duplicate, not a second call", () => {
    const work = tempDir();
    const dir = join(work, "--demo--", "session-fixture-aaa");
    mkdirSync(dir, { recursive: true });
    copyFileSync(join(GOOD, "--demo--", "session-fixture-aaa", "session.v4.jsonl"), join(dir, "session.v4.jsonl"));
    const companion = readFileSync(join(GOOD, "--demo--", "session-fixture-aaa", USAGE_LOG_NAME), "utf8").trim();
    writeFileSync(join(dir, USAGE_LOG_NAME), `${companion}\n${companion.split("\n")[0]}\n`);

    const result = checkSessions(work);
    assert.ok(result.problems.some((problem) => /duplicate companion usage event for seq 2/.test(problem)));
  });
});

describe("checkSessions", () => {
  test("good fixtures cover every call", () => {
    const result = checkSessions(GOOD);
    assert.equal(result.logs, 2);
    assert.equal(result.modelCalls, 3);
    assert.equal(result.usageEvents, 3);
    assert.deepEqual(result.problems, []);
  });

  test("bad fixtures fail because the calls have no usage event at all", () => {
    const result = checkSessions(BAD);
    assert.equal(result.modelCalls, 2);
    assert.equal(result.usageEvents, 0);
    assert.ok(result.problems.some((problem) => /2 model call\(s\) and no usage event/.test(problem)));
  });

  test("a call with no provider usage block says --write cannot help", () => {
    const work = tempDir();
    const dir = join(work, "session-no-block");
    mkdirSync(dir, { recursive: true });
    const events = [
      { type: "session", id: "session-no-block", version: 4 },
      { type: "step/start", seq: 1, time: 1000, data: { turn: 1, step: 1 } },
      {
        type: "assistant/message",
        seq: 2,
        time: 2000,
        data: {
          turn: 1,
          step: 1,
          message: { role: "assistant", content: [], source: { kind: "model", provider: "p", model: "m" } },
        },
      },
    ];
    writeFileSync(join(dir, "session.v4.jsonl"), events.map((event) => JSON.stringify(event)).join("\n") + "\n");

    const result = checkSessions(work);
    assert.equal(result.problems.length, 1);
    assert.match(result.problems[0], /carries a provider usage block/);
    assert.doesNotMatch(result.problems[0], /--write/);
  });

  test("inline fixtures pass without a companion file", () => {
    const result = checkSessions(INLINE);
    assert.deepEqual(result.problems, []);
    assert.equal(result.usageEvents, 1);
  });
});

describe("the two commands", () => {
  const node = process.execPath;
  const reader = join(HERE, "session-usage.mjs");
  const check = join(HERE, "check-session-usage.mjs");

  test("the reader totals one day with one command", () => {
    const run = spawnSync(node, [reader, "--sessions", GOOD, "--day", DAY, "--json"], { encoding: "utf8" });
    assert.equal(run.status, 0, run.stderr);
    const payload = JSON.parse(run.stdout);
    assert.equal(payload.day, DAY);
    assert.equal(payload.calls, 3);
    assert.equal(payload.prompt_tokens, 3850);
    assert.equal(payload.prompt_cache_hit_tokens, 500);
    assert.equal(payload.completion_tokens, 350);
    assert.equal(payload.cache_share_pct, (500 / 3850) * 100);
  });

  test("--write is idempotent and leaves the check green", () => {
    const work = tempDir();
    const dir = join(work, "--demo--", "session-fixture-aaa");
    mkdirSync(dir, { recursive: true });
    copyFileSync(join(BAD, "--demo--", "session-fixture-aaa", "session.v4.jsonl"), join(dir, "session.v4.jsonl"));

    const first = spawnSync(node, [reader, "--sessions", work, "--write", "--quiet"], { encoding: "utf8" });
    assert.equal(first.status, 0, first.stderr);
    const once = readFileSync(join(dir, USAGE_LOG_NAME), "utf8");
    assert.equal(once.trim().split("\n").length, 2);

    // A second run must replace, not append: two events per call would read as two calls.
    const second = spawnSync(node, [reader, "--sessions", work, "--write", "--quiet"], { encoding: "utf8" });
    assert.equal(second.status, 0, second.stderr);
    assert.equal(readFileSync(join(dir, USAGE_LOG_NAME), "utf8"), once);

    const checked = spawnSync(node, [check, "--sessions", work], { encoding: "utf8" });
    assert.equal(checked.status, 0, checked.stderr);
    assert.match(checked.stdout, /every call covered/);
  });

  test("the check exits 0 on covered fixtures and 1 when a call has no usage", () => {
    const good = spawnSync(node, [check, "--fixtures", GOOD], { encoding: "utf8" });
    assert.equal(good.status, 0, good.stderr);
    assert.match(good.stdout, /every call covered/);

    const bad = spawnSync(node, [check, "--fixtures", BAD], { encoding: "utf8" });
    assert.equal(bad.status, 1);
    assert.match(bad.stderr, /no usage event/);

    const partial = spawnSync(node, [check, "--fixtures", PARTIAL], { encoding: "utf8" });
    assert.equal(partial.status, 1);
    assert.match(partial.stderr, /seq 5/);
  });

  test("the check refuses a missing fixture tree with exit 2", () => {
    const run = spawnSync(node, [check, "--fixtures", join(FIXTURES, "does-not-exist")], { encoding: "utf8" });
    assert.equal(run.status, 2);
  });
});

describe("compressed session logs", () => {
  test("reads a .zstd log when this Node has a zstd decoder", (t) => {
    const zstd = zlib.zstdCompressSync;
    if (typeof zstd !== "function") {
      t.skip(`Node ${process.version} has no zstdCompressSync`);
      return;
    }
    const source = join(GOOD, "--demo--", "session-fixture-bbb", "session.v4.jsonl");
    const dir = tempDir();
    const compressed = join(dir, "session.v4.jsonl.zstd");
    writeFileSync(compressed, zstd(readFileSync(source)));
    const session = readSession(compressed);
    assert.equal(session.calls.length, 1);
    assert.equal(session.usage.length, 1);
    assert.equal(session.usage[0].model, "z-ai/glm-5.3-flash-ultrafast");
  });
});

