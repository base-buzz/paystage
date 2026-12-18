/**
 * Session token usage: one `usage` event per model call, from the harness session log.
 *
 * The harness already records the provider's own usage block on every `assistant/message`
 * (`inputTokens`, `outputTokens`, `cacheReadTokens`, `cacheWriteTokens`), and the routed
 * provider/model on `message.source`. What it does not write is a stable `usage` event a
 * reader can total without knowing the message shape. This module extracts that event,
 * materializes one per call in the session's own log directory, totals it for a UTC day,
 * and tells a check when a session logged a model call without a usage event.
 *
 * No estimation. `prompt_tokens`, `prompt_cache_hit_tokens` and `completion_tokens` are
 * the provider's numbers as passed through `TokenUsage`; a character count is never used.
 *
 * Event shape (`usage.v1.jsonl`, one JSON object per line):
 *
 *   {
 *     "type": "usage",
 *     "v": 1,
 *     "at": "2026-12-14T09:00:24.000Z",
 *     "session": "session-...",
 *     "seq": 16, "turn": 1, "step": 1,
 *     "provider": "opengateway",
 *     "model": "deepseek/deepseek-v4.1-flash-eco",
 *     "prompt_tokens": 21964,
 *     "prompt_cache_hit_tokens": 5376,
 *     "prompt_cache_write_tokens": 0,
 *     "completion_tokens": 210,
 *     "total_tokens": 22174,
 *     "latency_ms": 3843,
 *     "first_token_ms": 2817
 *   }
 *
 * `prompt_tokens` is the whole prompt: uncached input + cache read + cache write.
 * `latency_ms` is wall time from `step/start` to the settled assistant message, so it
 * includes queueing and streaming; `first_token_ms` is the first content chunk.
 */

import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";
import * as zlib from "node:zlib";

export const USAGE_SCHEMA = 1;
export const USAGE_EVENT_TYPE = "usage";
export const USAGE_LOG_NAME = "usage.v1.jsonl";
export const SESSION_LOG_NAMES = ["session.v4.jsonl", "session.v4.jsonl.zstd"];

/** Fields every materialized usage event must carry, in the order the row names them. */
export const REQUIRED_USAGE_FIELDS = [
  "provider",
  "model",
  "prompt_tokens",
  "prompt_cache_hit_tokens",
  "completion_tokens",
  "latency_ms",
];

const CONTENT_CHUNK_TYPES = new Set(["text", "reasoning", "tool-call"]);

function nonNegativeInteger(value) {
  return Number.isInteger(value) && value >= 0 ? value : undefined;
}

function stepKey(turn, step) {
  return `${turn}:${step}`;
}

function iso(ms) {
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

/**
 * Decompress a session log. Node 22+/24 has `zstdDecompressSync`; on Node 20 the
 * `zstd` CLI is the fallback, and a missing both is an explicit error rather than an
 * empty read that would look like "no model calls".
 */
export function readSessionLogText(path) {
  const bytes = readFileSync(path);
  if (!path.endsWith(".zstd")) return bytes.toString("utf8");
  if (typeof zlib.zstdDecompressSync === "function") return zlib.zstdDecompressSync(bytes).toString("utf8");
  try {
    return execFileSync("zstd", ["-dc", path], { encoding: "utf8", maxBuffer: 1024 * 1024 * 1024 });
  } catch (error) {
    throw new Error(
      `cannot decompress ${path}: this Node (${process.version}) has no zstd decoder and the \`zstd\` CLI failed (${error.code ?? error.message})`,
    );
  }
}

/**
 * Types a usage reader needs. A session log is mostly tool output and injected context;
 * prefiltering the raw line before JSON.parse is what keeps a 600 MB store out of the heap.
 * A line whose type is outside this set cannot contribute a model call or a usage event.
 */
export const USAGE_LINE_MARKERS = [
  '"type":"session"',
  '"type":"step/start"',
  '"type":"assistant/message"',
  '"type":"usage"',
  '"type":"plugin:',
];

/**
 * Parse a JSONL event stream; a malformed relevant line is an error, never silently
 * dropped. `markers` is a raw-text prefilter for large logs; pass null to parse every line.
 */
export function parseSessionEvents(text, sourcePath = "<session log>", { markers = null } = {}) {
  const events = [];
  let start = 0;
  let lineNumber = 1;
  while (start <= text.length) {
    const end = text.indexOf("\n", start);
    const stop = end === -1 ? text.length : end;
    const line = text.slice(start, stop).trim();
    if (line && (markers === null || markers.some((marker) => line.includes(marker)))) {
      try {
        const event = JSON.parse(line);
        if (event && typeof event === "object" && typeof event.type === "string") events.push(event);
      } catch {
        throw new Error(`${sourcePath}: line ${lineNumber} is not JSON`);
      }
    }
    if (end === -1) break;
    start = end + 1;
    lineNumber += 1;
  }
  return events;
}

export function sessionIdOf(events, fallback = null) {
  const header = events.find((event) => event.type === "session");
  if (typeof header?.id === "string" && header.id) return header.id;
  if (typeof header?.sessionId === "string" && header.sessionId) return header.sessionId;
  return fallback;
}

/**
 * Normalize the harness `TokenUsage` block. `inputTokens` is uncached input in the
 * current format, but providers differ: when `totalTokens` shows the input already
 * includes the cache, the prompt is not double-counted.
 */
export function normalizeUsage(raw) {
  if (!raw || typeof raw !== "object") return null;
  const input = nonNegativeInteger(raw.inputTokens);
  const output = nonNegativeInteger(raw.outputTokens);
  if (input === undefined || output === undefined) return null;
  const cacheRead = nonNegativeInteger(raw.cacheReadTokens) ?? 0;
  const cacheWrite = nonNegativeInteger(raw.cacheWriteTokens) ?? 0;
  const reportedTotal = nonNegativeInteger(raw.totalTokens);
  const inputIncludesCache =
    reportedTotal !== undefined && cacheRead + cacheWrite > 0 && reportedTotal === input + output;
  const prompt = inputIncludesCache ? input : input + cacheRead + cacheWrite;
  return {
    prompt_tokens: prompt,
    prompt_cache_hit_tokens: cacheRead,
    prompt_cache_write_tokens: cacheWrite,
    completion_tokens: output,
    total_tokens: reportedTotal ?? prompt + output,
  };
}

function usageFromStream(stream) {
  if (!Array.isArray(stream)) return null;
  for (const frame of stream) {
    if (frame?.type === "chunk" && frame.chunk?.type === "usage") {
      const normalized = normalizeUsage(frame.chunk.usage);
      if (normalized) return normalized;
    }
  }
  return null;
}

function firstContentChunkTime(stream) {
  if (!Array.isArray(stream)) return null;
  for (const frame of stream) {
    if (frame?.type === "chunk" && CONTENT_CHUNK_TYPES.has(frame.chunk?.type) && Number.isFinite(frame.time)) {
      return frame.time;
    }
  }
  return null;
}

/**
 * One model call is an assistant message the model produced. Synthetic assistant
 * messages (a title, a summary written by a different path) do not carry `source.kind`.
 */
export function isModelCall(event) {
  if (event?.type !== "assistant/message") return false;
  const source = event.data?.message?.source;
  if (!source || typeof source !== "object") return false;
  return source.kind === "model" || (typeof source.provider === "string" && typeof source.model === "string");
}

function usageEventFromCall(session, call, normalized, { eventSeq = null } = {}) {
  if (!normalized) return null;
  const at = iso(call.time);
  if (!at) return null;
  return {
    type: USAGE_EVENT_TYPE,
    v: USAGE_SCHEMA,
    at,
    session,
    seq: call.seq,
    ...(eventSeq === null ? {} : { usage_seq: eventSeq }),
    turn: call.turn,
    step: call.step,
    provider: call.provider,
    model: call.model,
    prompt_tokens: normalized.prompt_tokens,
    prompt_cache_hit_tokens: normalized.prompt_cache_hit_tokens,
    prompt_cache_write_tokens: normalized.prompt_cache_write_tokens,
    completion_tokens: normalized.completion_tokens,
    total_tokens: normalized.total_tokens,
    latency_ms: call.latency_ms,
    first_token_ms: call.first_token_ms,
  };
}

/**
 * Fold a session's events into calls, the usage events the log already carries, and the
 * calls that have no usage event. Inline `usage` events (a future harness) win over the
 * derived record; the derived record is what `--write` materializes.
 */
export function extractSessionUsage(events, { session, path = null } = {}) {
  const id = session ?? sessionIdOf(events, path ? basename(dirname(path)) : "unknown");
  const stepStarts = new Map();
  const calls = [];
  const inline = [];
  const derived = [];

  for (const event of events) {
    if (event.type === "step/start") {
      const { turn, step } = event.data ?? {};
      if (Number.isInteger(turn) && Number.isInteger(step)) stepStarts.set(stepKey(turn, step), event.time);
      continue;
    }
    if (event.type === USAGE_EVENT_TYPE || event.type.startsWith("plugin:") && event.type.endsWith("/usage")) {
      // An inline event may nest its record under `data` (like other harness events) or
      // carry the documented top-level record shape used by the companion file.
      const data = event.data && typeof event.data === "object" ? event.data : event;
      const normalized = {
        prompt_tokens: nonNegativeInteger(data.prompt_tokens),
        prompt_cache_hit_tokens: nonNegativeInteger(data.prompt_cache_hit_tokens) ?? 0,
        prompt_cache_write_tokens: nonNegativeInteger(data.prompt_cache_write_tokens) ?? 0,
        completion_tokens: nonNegativeInteger(data.completion_tokens),
        total_tokens: nonNegativeInteger(data.total_tokens),
      };
      if (normalized.prompt_tokens === undefined || normalized.completion_tokens === undefined) continue;
      inline.push({
        type: USAGE_EVENT_TYPE,
        v: USAGE_SCHEMA,
        at: data.at ?? iso(event.time),
        session: data.session ?? id,
        seq: nonNegativeInteger(data.seq ?? data.call_seq) ?? null,
        turn: nonNegativeInteger(data.turn) ?? null,
        step: nonNegativeInteger(data.step) ?? null,
        provider: data.provider ?? null,
        model: data.model ?? null,
        ...normalized,
        latency_ms: nonNegativeInteger(data.latency_ms) ?? null,
        first_token_ms: nonNegativeInteger(data.first_token_ms) ?? null,
      });
      continue;
    }
    if (!isModelCall(event)) continue;

    const source = event.data?.message?.source ?? {};
    const turn = Number.isInteger(event.data?.turn) ? event.data.turn : null;
    const step = Number.isInteger(event.data?.step) ? event.data.step : null;
    const started = turn !== null && step !== null ? stepStarts.get(stepKey(turn, step)) : undefined;
    const firstToken = firstContentChunkTime(event.data?.stream);
    const call = {
      seq: event.seq,
      turn,
      step,
      time: event.time,
      provider: source.provider ?? null,
      model: source.model ?? null,
      path,
      latency_ms: Number.isFinite(started) && Number.isFinite(event.time) ? event.time - started : null,
      first_token_ms: Number.isFinite(started) && Number.isFinite(firstToken) ? firstToken - started : null,
    };
    calls.push(call);
    const normalized = normalizeUsage(event.data?.usage) ?? usageFromStream(event.data?.stream);
    const derivedEvent = usageEventFromCall(id, call, normalized);
    if (derivedEvent) derived.push(derivedEvent);
  }

  const inlineBySeq = new Map();
  for (const record of inline) {
    if (record.seq !== null && !inlineBySeq.has(record.seq)) inlineBySeq.set(record.seq, record);
  }
  const derivedBySeq = new Map(derived.map((record) => [record.seq, record]));

  const usage = [];
  const missing = [];
  for (const call of calls) {
    const record = inlineBySeq.get(call.seq) ?? derivedBySeq.get(call.seq) ?? null;
    if (record) usage.push(record);
    else missing.push(call);
  }
  // Keep inline records with no matching call (for example, a usage event retained from
  // an older format); a check can still read them, but they cannot cover a call.
  for (const record of inline) if (record.seq === null || !calls.some((call) => call.seq === record.seq)) usage.push(record);

  return { session: id, path, calls, usage, missing, derived, inline };
}

/** Read one session log and its companion usage log, if present. */
export function readSession(path, { companion = true } = {}) {
  const events = parseSessionEvents(readSessionLogText(path), path, { markers: USAGE_LINE_MARKERS });
  const session = sessionIdOf(events, basename(dirname(path)));
  const extracted = extractSessionUsage(events, { session, path });
  const usagePath = join(dirname(path), USAGE_LOG_NAME);
  let materialized = [];
  let materializedPath = null;
  if (companion && existsSync(usagePath)) {
    materializedPath = usagePath;
    materialized = parseSessionEvents(readFileSync(usagePath, "utf8"), usagePath)
      .filter((event) => event.type === USAGE_EVENT_TYPE)
      .map((event) => ({ ...event }));
  }
  return { ...extracted, usagePath, materializedPath, materialized };
}

/** Recursively find `session.v4.jsonl[.zstd]` under a sessions root. */
export function findSessionLogs(root) {
  const found = [];
  const walk = (dir) => {
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.isFile() && SESSION_LOG_NAMES.includes(entry.name)) found.push(full);
    }
  };
  walk(root);
  return found.sort();
}

/** Serialize usage records in a stable order, one JSON object per line. */
export function serializeUsage(records) {
  return records
    .slice()
    .sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0) || String(a.at).localeCompare(String(b.at)))
    .map((record) => JSON.stringify(record))
    .join("\n") + (records.length ? "\n" : "");
}

/** Write (or replace) a session's companion usage log atomically. */
export function writeUsageLog(sessionDir, records) {
  if (!records.length) return null;
  const target = join(sessionDir, USAGE_LOG_NAME);
  const temp = `${target}.tmp-${process.pid}`;
  writeFileSync(temp, serializeUsage(records), { mode: 0o600 });
  renameSync(temp, target);
  return target;
}

export function removeUsageLog(sessionDir) {
  const target = join(sessionDir, USAGE_LOG_NAME);
  if (existsSync(target)) {
    rmSync(target);
    return target;
  }
  return null;
}

/** The required fields plus non-negative integer shapes; returns human-readable problems. */
export function usageRecordProblems(record, label = "usage") {
  const problems = [];
  for (const field of REQUIRED_USAGE_FIELDS) {
    if (!(field in record)) problems.push(`${label}: missing ${field}`);
  }
  if (typeof record.provider !== "string" || !record.provider) problems.push(`${label}: provider is not a non-empty string`);
  if (typeof record.model !== "string" || !record.model) problems.push(`${label}: model is not a non-empty string`);
  for (const field of ["prompt_tokens", "prompt_cache_hit_tokens", "completion_tokens", "latency_ms"]) {
    if (!Number.isInteger(record[field]) || record[field] < 0) problems.push(`${label}: ${field} is not a non-negative integer`);
  }
  if (Number.isInteger(record.prompt_tokens) && Number.isInteger(record.prompt_cache_hit_tokens)) {
    if (record.prompt_cache_hit_tokens > record.prompt_tokens) {
      problems.push(`${label}: prompt_cache_hit_tokens ${record.prompt_cache_hit_tokens} exceeds prompt_tokens ${record.prompt_tokens}`);
    }
  }
  return problems;
}

/** Sum a set of usage records; cache share is cache-hit prompt tokens / whole prompt. */
export function summarizeUsage(records) {
  const totals = {
    calls: records.length,
    prompt_tokens: 0,
    prompt_cache_hit_tokens: 0,
    prompt_cache_write_tokens: 0,
    completion_tokens: 0,
    total_tokens: 0,
    latency_ms: 0,
    latency_calls: 0,
    sessions: new Set(),
    providers: new Map(),
    models: new Map(),
  };
  for (const record of records) {
    totals.prompt_tokens += record.prompt_tokens ?? 0;
    totals.prompt_cache_hit_tokens += record.prompt_cache_hit_tokens ?? 0;
    totals.prompt_cache_write_tokens += record.prompt_cache_write_tokens ?? 0;
    totals.completion_tokens += record.completion_tokens ?? 0;
    totals.total_tokens += record.total_tokens ?? (record.prompt_tokens ?? 0) + (record.completion_tokens ?? 0);
    if (Number.isInteger(record.latency_ms)) {
      totals.latency_ms += record.latency_ms;
      totals.latency_calls += 1;
    }
    if (record.session) totals.sessions.add(record.session);
    const provider = record.provider ?? "unknown";
    const model = record.model ?? "unknown";
    for (const [key, map] of [
      [provider, totals.providers],
      [model, totals.models],
    ]) {
      const row = map.get(key) ?? { calls: 0, prompt_tokens: 0, cache_hit_tokens: 0, completion_tokens: 0 };
      row.calls += 1;
      row.prompt_tokens += record.prompt_tokens ?? 0;
      row.cache_hit_tokens += record.prompt_cache_hit_tokens ?? 0;
      row.completion_tokens += record.completion_tokens ?? 0;
      map.set(key, row);
    }
  }
  totals.sessions = totals.sessions.size;
  totals.cache_share = totals.prompt_tokens > 0 ? totals.prompt_cache_hit_tokens / totals.prompt_tokens : null;
  totals.cache_share_pct = totals.cache_share === null ? null : totals.cache_share * 100;
  totals.average_latency_ms = totals.latency_calls > 0 ? Math.round(totals.latency_ms / totals.latency_calls) : null;
  totals.providers = Object.fromEntries(totals.providers);
  totals.models = Object.fromEntries(totals.models);
  return totals;
}

/** UTC day of a record, from its `at`. */
export function utcDay(record) {
  const at = typeof record.at === "string" ? record.at : "";
  return /^\d{4}-\d{2}-\d{2}/.test(at) ? at.slice(0, 10) : null;
}

export function defaultSessionsRoot() {
  const home = process.env.DSH_HOME || join(homedir(), ".dsh");
  return process.env.DSH_SESSIONS || join(home, "sessions");
}

const USAGE_CORE_FIELDS = [
  "provider",
  "model",
  "prompt_tokens",
  "prompt_cache_hit_tokens",
  "prompt_cache_write_tokens",
  "completion_tokens",
  "total_tokens",
];

function sameUsageCore(a, b) {
  return USAGE_CORE_FIELDS.every((field) => a[field] === undefined || b[field] === undefined || a[field] === b[field]);
}

/**
 * Check a sessions tree. Every model call must have a usage event, either inline in the
 * session log (`type: "usage"`) or in the session's `usage.v1.jsonl` companion. A usage
 * block on the assistant message alone is not an event; it is the source the event is
 * derived from, and the failure names the write command.
 */
export function checkSessions(root) {
  const logs = findSessionLogs(root);
  const problems = [];
  const sessions = [];
  let modelCalls = 0;
  let usageEvents = 0;

  for (const path of logs) {
    let session;
    try {
      session = readSession(path);
    } catch (error) {
      problems.push(`${path}: ${error instanceof Error ? error.message : String(error)}`);
      continue;
    }
    modelCalls += session.calls.length;
    const eventUsage = new Map();
    const inlineSeqs = new Set();
    const materializedSeqs = new Set();
    const derivedBySeq = new Map(session.derived.map((record) => [record.seq, record]));
    for (const record of session.inline) {
      if (record.seq === null || record.seq === undefined) {
        problems.push(`${session.session}: usage event at ${record.at ?? "unknown time"} has no seq, so it covers no model call`);
        continue;
      }
      if (inlineSeqs.has(record.seq)) {
        problems.push(`${session.session}: duplicate inline usage event for seq ${record.seq}`);
        continue;
      }
      inlineSeqs.add(record.seq);
      eventUsage.set(record.seq, record);
    }
    for (const record of session.materialized) {
      if (record.seq === null || record.seq === undefined) {
        problems.push(`${session.session}: usage event at ${record.at ?? "unknown time"} has no seq, so it covers no model call`);
        continue;
      }
      if (materializedSeqs.has(record.seq)) {
        problems.push(`${session.session}: duplicate companion usage event for seq ${record.seq}`);
        continue;
      }
      materializedSeqs.add(record.seq);
      const inline = eventUsage.get(record.seq);
      if (inline) {
        if (!sameUsageCore(inline, record)) {
          problems.push(`${session.session}: companion usage event for seq ${record.seq} disagrees with the inline event`);
        }
        continue;
      }
      eventUsage.set(record.seq, record);
    }
    usageEvents += eventUsage.size;
    sessions.push({ session: session.session, path, calls: session.calls.length, usage: eventUsage.size });

    if (session.calls.length > 0 && eventUsage.size === 0) {
      problems.push(
        `${session.session}: ${session.calls.length} model call(s) and no usage event — ${
          session.derived.length > 0
            ? `run \`node bin/session-usage.mjs --write\` to materialize ${USAGE_LOG_NAME} in ${dirname(path)}`
            : "none of the calls carries a provider usage block, so an event cannot be materialized; the harness must record usage first"
        }`,
      );
      // One finding for the session, not one per call: a 31-call session with no usage
      // would otherwise bury the next finding under 31 lines of the same cause.
      continue;
    }

    const seen = new Set();
    for (const call of session.calls) {
      const record = eventUsage.get(call.seq);
      const derived = derivedBySeq.get(call.seq);
      if (!record) {
        problems.push(
          `${session.session}: call seq ${call.seq} (turn ${call.turn ?? "?"} step ${call.step ?? "?"}) has no usage event — ${
            derived
              ? `run \`node bin/session-usage.mjs --write\` to materialize ${USAGE_LOG_NAME} in ${dirname(path)}`
              : "the assistant message carries no provider usage block, so the event cannot be verified or materialized"
          }`,
        );
        continue;
      }
      seen.add(call.seq);
      for (const problem of usageRecordProblems(record, `${session.session} seq ${call.seq}`)) problems.push(problem);
      if (record.provider !== call.provider) {
        problems.push(`${session.session} seq ${call.seq}: usage provider ${JSON.stringify(record.provider)} does not match the call ${JSON.stringify(call.provider)}`);
      }
      if (record.model !== call.model) {
        problems.push(`${session.session} seq ${call.seq}: usage model ${JSON.stringify(record.model)} does not match the call ${JSON.stringify(call.model)}`);
      }
      if (record.session !== undefined && record.session !== session.session) {
        problems.push(`${session.session} seq ${call.seq}: usage event names session ${JSON.stringify(record.session)}`);
      }
      // The companion is derived state. Presence alone is not enough: a stale or hand-edited
      // record must not pass merely because it names a seq that exists. Recompute the
      // provider's numbers from the assistant message and compare them field by field.
      const expected = derived;
      if (!expected) {
        problems.push(
          `${session.session} seq ${call.seq}: usage event exists but the assistant message carries no usage block, so the event cannot be verified`,
        );
      } else {
        for (const field of ["provider", "model", "prompt_tokens", "prompt_cache_hit_tokens", "prompt_cache_write_tokens", "completion_tokens", "total_tokens"]) {
          if (expected[field] !== undefined && record[field] !== expected[field]) {
            problems.push(
              `${session.session} seq ${call.seq}: usage ${field} ${JSON.stringify(record[field])} disagrees with the assistant message ${JSON.stringify(expected[field])}`,
            );
          }
        }
        if (Number.isInteger(expected.latency_ms) && Number.isInteger(record.latency_ms) && Math.abs(record.latency_ms - expected.latency_ms) > 1) {
          problems.push(
            `${session.session} seq ${call.seq}: usage latency_ms ${record.latency_ms} disagrees with the assistant message ${expected.latency_ms}`,
          );
        }
      }
    }
    for (const seq of eventUsage.keys()) {
      if (!session.calls.some((call) => call.seq === seq)) {
        problems.push(`${session.session}: usage event seq ${seq} has no matching model call`);
      }
    }
  }

  return { root, logs: logs.length, sessions, modelCalls, usageEvents, problems };
}

/** UTC day validation. */
export function isValidDay(day) {
  return typeof day === "string" && /^\d{4}-\d{2}-\d{2}$/.test(day) && !Number.isNaN(Date.parse(`${day}T00:00:00Z`));
}
