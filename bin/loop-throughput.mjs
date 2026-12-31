#!/usr/bin/env node
/**
 * RecordSeal loop scoreboard — the hourly throughput report (#199).
 *
 *   node bin/loop-throughput.mjs                 # the last hour, human-readable
 *   node bin/loop-throughput.mjs --hours 6       # a wider window
 *   node bin/loop-throughput.mjs --json          # the same numbers as JSON
 *   node bin/loop-throughput.mjs --send          # also email the report to gb (hourly cron mode)
 *   node bin/loop-throughput.mjs --now 2026-12-31T02:00:00Z --hours 1   # reproducible window
 *
 * What it reports, from `loop.events` + the lane-run logs those events point at:
 *   - lane starts        lane_spawn outcome=started events in the window (each start/resume is one)
 *   - tokens             step_end usage summed from each unique lane-run log referenced by a start
 *                        in the window; a retried/resumed lane reuses one log, so it is read once
 *   - rows proposed      distinct rows with a transition to proposed in the window
 *   - rows merged        distinct rows with a transition to closed in the window
 *   - tokens / merged    tokens divided by rows merged (null when nothing merged or no log measured)
 *   - failures by provider  top failure reasons (429, collect refused, gate failed, timeout, killed,
 *                        other) grouped by the model provider recorded on the lane's route
 *   - DeepSeek Direct    spend against the USD 200 total budget gb approved on 2026-12-31
 *                        (stop at about USD 180 and email gb before going further)
 *
 * **DeepSeek Direct budget (gb email 2026-12-31T01:58:21Z, Dave):** "Dave approved a capped DeepSeek
 * Direct budget of USD 200 total, with auto top-up off... Track spend against the USD 200 cap in the
 * hourly scoreboard. Stop at about USD 180 and email me before going further. No auto top-up and no
 * extra spend beyond USD 200." Row #199 body adds: "gb 2026-12-31 15:03 NZDT (Dave): track DeepSeek
 * Direct spend against the USD 200 cap in the hourly scoreboard; stop at about USD 180 and email gb
 * before going further." The budget starts at the approval timestamp; all-time ledger spend is shown
 * beside it for context. The cap/threshold/start can be overridden by env for a fixture:
 * DEEPSEEK_DIRECT_CAP_USD, DEEPSEEK_DIRECT_WARN_USD, DEEPSEEK_DIRECT_BUDGET_START.
 *
 * **Store access:** the loop store is the local `opsloop` Postgres (rule 51). This script uses the
 * `psql` CLI so paystage needs no new dependency; set LOOP_DB_URL or pass --dsn. Missing is null,
 * never a silently invented zero: a missing log marks the token total incomplete, an unpriced spend
 * row makes spend unknown.
 *
 * Exit 0 report produced (and sent when --send) · 2 usage/store/log error · 10 --send failed.
 */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const OPS_ROOT = process.env.OPS_ROOT || "/work/.wt/ops-run";
const DEFAULT_DSN = "postgresql://postgres@127.0.0.1:5432/opsloop";

export const DEEPSEEK_DIRECT_PROVIDER = "deepseek-official";
export const DEEPSEEK_DIRECT_CAP_USD = 200;
export const DEEPSEEK_DIRECT_WARN_USD = 180;
export const DEEPSEEK_DIRECT_BUDGET_START = "2026-12-31T01:58:21.000Z";

export const FAILURE_REASONS = ["429", "collect refused", "gate failed", "timeout", "killed", "other"];

const numOrNull = (value) => {
  if (value === null || value === undefined || value === "") return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
};

const round = (n, digits = 1) => (typeof n === "number" && Number.isFinite(n) ? Number(n.toFixed(digits)) : null);

export function parseEvidence(evidence) {
  if (!evidence) return {};
  if (typeof evidence === "object") return evidence;
  try {
    const parsed = JSON.parse(String(evidence));
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

/**
 * Classify one failure message into the scoreboard's buckets. Order matters: a gate check that timed
 * out is a gate failure, not a lane timeout; a 429 that mentions a concurrent limit is still a 429.
 */
export function classifyFailureReason(text) {
  const s = String(text ?? "");
  if (!s.trim()) return "other";
  if (/\b429\b|rate[ _-]?limit|too many requests|tier_limit_exceeded|concurrent request limit|request-per-minute limit/i.test(s)) return "429";
  if (/\bgate\b|ci-local|ci[- ]failed|ci:failure|check-claims|pre-push|local gate/i.test(s)) return "gate failed";
  if (/time[ -]?out|timed out|ETIMEDOUT/i.test(s)) return "timeout";
  if (/\bkilled\b|SIGKILL|SIGTERM|terminated by signal/i.test(s)) return "killed";
  if (/collect|needs[- ]rebase|propose refused|no RESULT|RESULT\.txt/i.test(s)) return "collect refused";
  return "other";
}

/** Provider from a lane_spawn event's evidence, falling back to route_account -> provider map. */
export function providerFromEvidence(evidence, accounts = null) {
  const ev = parseEvidence(evidence);
  const route = ev.model_route ?? ev.chosen_model ?? "";
  if (typeof route === "string" && route.includes("/")) return route.slice(0, route.indexOf("/"));
  if (typeof ev.provider === "string" && ev.provider.trim()) return ev.provider.trim();
  const account = ev.route_account;
  if (account && accounts && accounts[account]?.provider) return String(accounts[account].provider);
  return "unknown";
}

/**
 * Read one lane-run.jsonl log. Usage comes from `status/step_end` blocks (DSH: inputTokens /
 * cacheReadTokens / outputTokens; OpenAI-shaped: prompt_tokens / completion_tokens / cached_tokens).
 * The terminal failure is the last `final`/`status` reason when it is an error, else the last `error`
 * line; a lane that errored and then resumed to completion has no terminal failure.
 */
export function readLaneLog(text) {
  const tokens = { uncached_in: 0, cached_in: 0, out: 0, total: 0 };
  let steps = 0;
  let sawUsage = false;
  let lastFinal = null;
  let lastStatusReason = null;
  let lastError = null;
  for (const line of String(text ?? "").split("\n")) {
    if (!line.trim()) continue;
    let entry;
    try { entry = JSON.parse(line); } catch { continue; }
    if (!entry || typeof entry !== "object") continue;
    if (entry.type === "status" && entry.phase === "step_end") {
      steps += 1;
      const u = entry.usage;
      if (u && typeof u === "object") {
        let uncached = 0;
        let cached = 0;
        let out = 0;
        if (u.inputTokens !== undefined || u.outputTokens !== undefined) {
          uncached = Number(u.inputTokens) || 0;
          cached = Number(u.cacheReadTokens) || 0;
          out = Number(u.outputTokens) || 0;
        } else if (u.prompt_tokens !== undefined || u.completion_tokens !== undefined) {
          cached = Number(u.prompt_tokens_details?.cached_tokens ?? u.cacheReadTokens ?? 0) || 0;
          uncached = Math.max(0, (Number(u.prompt_tokens) || 0) - cached);
          out = Number(u.completion_tokens) || 0;
        }
        let total = uncached + cached + out;
        if (total === 0 && Number.isFinite(Number(u.totalTokens))) total = Number(u.totalTokens);
        if (total > 0) {
          sawUsage = true;
          tokens.uncached_in += uncached;
          tokens.cached_in += cached;
          tokens.out += out;
          tokens.total += total;
        }
      }
    } else if (entry.type === "final") {
      lastFinal = entry.reason ?? null;
    } else if (entry.type === "status" && entry.reason !== undefined) {
      lastStatusReason = entry.reason;
    } else if (entry.type === "error") {
      lastError = entry.message ?? null;
    }
  }
  const errorMessageOf = (reason) => {
    if (reason && typeof reason === "object" && reason.kind === "error") {
      return String(reason.error?.message ?? reason.message ?? JSON.stringify(reason));
    }
    if (typeof reason === "string" && reason.trim()) return reason;
    return null;
  };
  let failure = null;
  if (lastFinal !== null) {
    failure = errorMessageOf(lastFinal);
  } else if (lastStatusReason !== null) {
    failure = errorMessageOf(lastStatusReason);
  } else if (lastError !== null) {
    failure = String(lastError);
  }
  return {
    steps,
    tokens: sawUsage ? tokens : null,
    failure: failure ? { message: failure, category: classifyFailureReason(failure) } : null,
  };
}

/** Build row -> started lane_spawn events (oldest first) for provider attribution. */
export function indexStartedEvents(events) {
  const byRow = new Map();
  for (const e of events ?? []) {
    if (e?.kind !== "lane_spawn" || e.outcome !== "started" || e.row_id === null || e.row_id === undefined) continue;
    const row = Number(e.row_id);
    if (!byRow.has(row)) byRow.set(row, []);
    byRow.get(row).push(e);
  }
  for (const list of byRow.values()) list.sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  return byRow;
}

function providerForRow(byRow, rowId, atMs, accounts) {
  if (rowId === null || rowId === undefined) return "unknown";
  const list = byRow.get(Number(rowId));
  if (!list || !list.length) return "unknown";
  let chosen = null;
  for (const e of list) {
    if (Date.parse(e.at) <= atMs) chosen = e;
  }
  return chosen ? providerFromEvidence(chosen.evidence, accounts) : "unknown";
}

function providerForEvent(e, byRow, accounts) {
  const ev = parseEvidence(e.evidence);
  if (ev.model_route || ev.chosen_model || ev.provider || ev.route_account) {
    const p = providerFromEvidence(ev, accounts);
    if (p !== "unknown") return p;
  }
  return providerForRow(byRow, e.row_id, Date.parse(e.at), accounts);
}

function logPathForEvent(e) {
  const ev = parseEvidence(e.evidence);
  if (ev.output_log) return String(ev.output_log);
  if (ev.worktree) return join(String(ev.worktree), "artefacts", "lane-run.jsonl");
  return null;
}

/**
 * Pure scoreboard builder. `events` are the window's loop.events rows; `providerEvents` are the
 * latest lane_spawn started events for the rows in the window (may include events before the window);
 * `readLog(path)` returns the lane-run log text or null when unreadable; `spend` is the DeepSeek
 * Direct aggregate; `accounts` maps route_account -> provider.
 */
export function buildScoreboard({
  events = [],
  providerEvents = [],
  readLog = () => null,
  spend = null,
  accounts = null,
  now = Date.now(),
  hours = 1,
  budget = {},
} = {}) {
  const nowMs = typeof now === "number" ? now : Date.parse(now);
  const fromMs = nowMs - hours * 3_600_000;
  const byRow = indexStartedEvents([...providerEvents, ...events]);
  const started = events.filter((e) => e.kind === "lane_spawn" && e.outcome === "started");
  const proposedRows = new Set();
  const mergedRows = new Set();
  for (const e of events) {
    if (e.kind !== "transition") continue;
    if (e.outcome === "proposed" || e.to_state === "proposed") {
      if (e.row_id !== null && e.row_id !== undefined) proposedRows.add(Number(e.row_id));
    }
    if (e.to_state === "closed" || e.outcome === "merged") {
      if (e.row_id !== null && e.row_id !== undefined) mergedRows.add(Number(e.row_id));
    }
  }

  const observations = [];
  const addObservation = (o) => {
    if (!o || !o.category) return;
    observations.push(o);
  };

  // Event-derived failures (deduped by row + category + minute so a paired tick/transition counts once).
  for (const e of events) {
    const at = Date.parse(e.at);
    const provider = providerForEvent(e, byRow, accounts);
    const reason = String(e.reason ?? "");
    const minute = Math.floor(at / 60_000);
    if (e.kind === "lane_spawn" && e.outcome === "dead") {
      addObservation({ at, row_id: e.row_id, provider, category: "killed", source: "lane_spawn:dead", key: `${e.row_id}|killed|dead:${e.id}` });
    } else if (e.kind === "kill") {
      addObservation({ at, row_id: e.row_id, provider, category: "killed", source: "kill", key: `${e.row_id}|killed|kill:${e.id}` });
    } else if (e.kind === "lane_collect") {
      const evOutcome = parseEvidence(e.evidence).outcome;
      const refused = e.outcome === "needs_rebase"
        || ["refused", "no-result", "needs-rebase"].includes(String(evOutcome ?? ""))
        || (e.outcome && !["proposed", ""].includes(String(e.outcome)));
      if (refused) addObservation({ at, row_id: e.row_id, provider, category: "collect refused", source: "lane_collect", key: `${e.row_id}|collect refused|${minute}` });
    } else if (e.kind === "tick") {
      if (e.outcome === "ci-failed") {
        const cat = classifyFailureReason(reason);
        const category = cat === "other" ? "gate failed" : cat;
        addObservation({ at, row_id: e.row_id, provider, category, source: "tick:ci-failed", key: `${e.row_id}|${category}|${minute}` });
      } else if (e.outcome === "needs-rebase") {
        addObservation({ at, row_id: e.row_id, provider, category: "collect refused", source: "tick:needs-rebase", key: `${e.row_id}|collect refused|${minute}` });
      }
    } else if (e.kind === "transition") {
      const cat = classifyFailureReason(reason);
      if (e.outcome === "failed") {
        addObservation({ at, row_id: e.row_id, provider, category: cat, source: "transition:failed", key: `${e.row_id}|${cat}|${minute}` });
      } else if (["queued", "blocked"].includes(String(e.outcome)) && cat !== "other") {
        addObservation({ at, row_id: e.row_id, provider, category: cat, source: `transition:${e.outcome}`, key: `${e.row_id}|${cat}|${minute}` });
      }
    }
  }

  // Lane-run logs: one read per unique log path referenced by a start in the window.
  const logs = new Map();
  for (const e of started) {
    const path = logPathForEvent(e);
    if (!path) continue;
    const provider = providerForEvent(e, byRow, accounts);
    const existing = logs.get(path);
    if (existing) {
      existing.starts += 1;
      existing.providers.add(provider);
    } else {
      logs.set(path, { path, row_id: e.row_id, at: Date.parse(e.at), starts: 1, providers: new Set([provider]) });
    }
  }

  const tokens = { uncached_in: 0, cached_in: 0, out: 0, total: 0 };
  let logsRead = 0;
  let logsMissing = 0;
  let logsWithoutUsage = 0;
  let tokensComplete = true;
  const providerStats = new Map();
  const statFor = (provider) => {
    if (!providerStats.has(provider)) {
      providerStats.set(provider, { provider, starts: 0, tokens: 0, logs: 0, failures: new Map() });
    }
    return providerStats.get(provider);
  };
  for (const e of started) {
    const provider = providerForEvent(e, byRow, accounts);
    statFor(provider).starts += 1;
  }
  for (const meta of logs.values()) {
    const text = readLog(meta.path);
    if (text === null || text === undefined) {
      logsMissing += 1;
      tokensComplete = false;
      continue;
    }
    logsRead += 1;
    const parsed = readLaneLog(text);
    const provider = [...meta.providers][0] ?? "unknown";
    const stat = statFor(provider);
    stat.logs += 1;
    if (parsed.tokens) {
      tokens.uncached_in += parsed.tokens.uncached_in;
      tokens.cached_in += parsed.tokens.cached_in;
      tokens.out += parsed.tokens.out;
      tokens.total += parsed.tokens.total;
      stat.tokens += parsed.tokens.total;
    } else {
      logsWithoutUsage += 1;
      tokensComplete = false;
    }
    if (parsed.failure) {
      addObservation({
        at: meta.at,
        row_id: meta.row_id,
        provider,
        category: parsed.failure.category,
        source: "lane-run",
        key: `${meta.row_id}|${parsed.failure.category}|log:${meta.path}`,
      });
    }
  }

  // Dedupe observations and aggregate by provider + category.
  const seen = new Set();
  const failuresByProvider = new Map();
  for (const o of observations) {
    if (seen.has(o.key)) continue;
    seen.add(o.key);
    const stat = statFor(o.provider);
    stat.failures.set(o.category, (stat.failures.get(o.category) ?? 0) + 1);
    if (!failuresByProvider.has(o.provider)) failuresByProvider.set(o.provider, new Map());
    const m = failuresByProvider.get(o.provider);
    m.set(o.category, (m.get(o.category) ?? 0) + 1);
  }

  const rowsMerged = mergedRows.size;
  // A measured token total over merged rows is the ratio even when one log lacked usage; the
  // `tokens.complete` flag and `logs_without_usage` carry the caveat rather than hiding the number.
  const tokensPerMergedRow = rowsMerged > 0 && logsRead > 0 && tokens.total > 0
    ? round(tokens.total / rowsMerged, 1)
    : null;

  const providers = [...providerStats.values()]
    .map((s) => ({
      provider: s.provider,
      starts: s.starts,
      tokens: s.logs > 0 ? s.tokens : null,
      logs: s.logs,
      failures: [...s.failures.entries()]
        .map(([reason, count]) => ({ reason, count }))
        .sort((a, b) => b.count - a.count || a.reason.localeCompare(b.reason)),
    }))
    .sort((a, b) => b.starts - a.starts || a.provider.localeCompare(b.provider));

  const failures_by_provider = [...failuresByProvider.entries()]
    .map(([provider, m]) => ({
      provider,
      total: [...m.values()].reduce((a, b) => a + b, 0),
      reasons: [...m.entries()]
        .map(([reason, count]) => ({ reason, count }))
        .sort((a, b) => b.count - a.count || a.reason.localeCompare(b.reason)),
    }))
    .sort((a, b) => b.total - a.total || a.provider.localeCompare(b.provider));

  const allFailures = new Map();
  for (const p of failures_by_provider) {
    for (const r of p.reasons) allFailures.set(r.reason, (allFailures.get(r.reason) ?? 0) + r.count);
  }
  const failure_totals = [...allFailures.entries()]
    .map(([reason, count]) => ({ reason, count }))
    .sort((a, b) => b.count - a.count || a.reason.localeCompare(b.reason));

  return {
    at: new Date(nowMs).toISOString(),
    window: { from: new Date(fromMs).toISOString(), to: new Date(nowMs).toISOString(), hours },
    lane_starts: started.length,
    lane_start_rows: new Set(started.map((e) => e.row_id).filter((r) => r !== null && r !== undefined)).size,
    lane_logs: logs.size,
    tokens: {
      total: tokens.total,
      uncached_in: tokens.uncached_in,
      cached_in: tokens.cached_in,
      out: tokens.out,
      complete: tokensComplete,
      logs_read: logsRead,
      logs_missing: logsMissing,
      logs_without_usage: logsWithoutUsage,
    },
    rows_proposed: proposedRows.size,
    rows_merged: rowsMerged,
    tokens_per_merged_row: tokensPerMergedRow,
    failure_totals,
    failures_by_provider,
    providers,
    deepseek_direct: summarizeDeepSeekDirect(spend, budget),
  };
}

/** DeepSeek Direct spend against the gb-approved USD 200 total budget (stop at about USD 180). */
export function summarizeDeepSeekDirect(spend = null, budget = {}) {
  const capUsd = numOrNull(budget.capUsd) ?? DEEPSEEK_DIRECT_CAP_USD;
  const warnUsd = numOrNull(budget.warnUsd) ?? DEEPSEEK_DIRECT_WARN_USD;
  const budgetStart = budget.budgetStart ?? DEEPSEEK_DIRECT_BUDGET_START;
  const sinceRows = Number(spend?.since_budget_start_rows ?? 0) || 0;
  const sinceUnpriced = Number(spend?.since_budget_start_unpriced ?? 0) || 0;
  const sinceSum = numOrNull(spend?.since_budget_start_usd);
  const allRows = Number(spend?.all_time_rows ?? 0) || 0;
  const allUnpriced = Number(spend?.all_time_unpriced ?? 0) || 0;
  const allSum = numOrNull(spend?.all_time_usd);
  const spendUsd = sinceRows === 0 ? 0 : (sinceSum === null ? null : sinceSum);
  const allTimeUsd = allRows === 0 ? 0 : (allSum === null ? null : allSum);
  const complete = sinceUnpriced === 0;
  const pct = spendUsd === null ? null : round((spendUsd / capUsd) * 100, 1);
  const status = spendUsd === null ? "unknown" : spendUsd >= warnUsd ? "stop" : "ok";
  const remainingToWarn = spendUsd === null ? null : round(Math.max(0, warnUsd - spendUsd), 2);
  const warning = status === "stop"
    ? `STOP: DeepSeek Direct spend $${spendUsd.toFixed(2)} has reached the $${warnUsd} threshold of the $${capUsd} cap — email gb before going further.`
    : null;
  return {
    provider: DEEPSEEK_DIRECT_PROVIDER,
    budget_start: budgetStart,
    cap_usd: capUsd,
    warn_usd: warnUsd,
    spend_usd: spendUsd,
    pct_of_cap: pct,
    remaining_to_warn_usd: remainingToWarn,
    complete,
    unpriced_rows: sinceUnpriced,
    rows: sinceRows,
    status,
    warning,
    all_time_usd: allTimeUsd,
    all_time_rows: allRows,
    all_time_unpriced: allUnpriced,
  };
}

const fmtInt = (n) => (typeof n === "number" && Number.isFinite(n) ? Math.round(n).toLocaleString("en-US") : "n/a");
const fmtUsd = (n) => (typeof n === "number" && Number.isFinite(n) ? `$${n.toFixed(2)}` : "unknown");

export function formatText(report) {
  const lines = [];
  lines.push(`RecordSeal loop scoreboard — ${report.window.from} → ${report.window.to} (${report.window.hours}h)`);
  lines.push(`lane starts: ${fmtInt(report.lane_starts)} (${fmtInt(report.lane_start_rows)} row(s), ${fmtInt(report.lane_logs)} log(s))`);
  const t = report.tokens;
  const tokenNote = t.complete ? "" : ` · INCOMPLETE (${t.logs_missing} missing log(s), ${t.logs_without_usage} without usage)`;
  lines.push(`tokens: ${fmtInt(t.total)} (uncached in ${fmtInt(t.uncached_in)} · cached in ${fmtInt(t.cached_in)} · out ${fmtInt(t.out)}) · ${fmtInt(t.logs_read)} log(s) read${tokenNote}`);
  lines.push(`rows proposed: ${fmtInt(report.rows_proposed)}`);
  lines.push(`rows merged: ${fmtInt(report.rows_merged)}`);
  lines.push(`tokens per merged row: ${report.tokens_per_merged_row === null ? "n/a" : fmtInt(report.tokens_per_merged_row)}`);
  if (!report.failures_by_provider.length) {
    lines.push("failures by provider: none");
  } else {
    lines.push("failures by provider:");
    for (const p of report.failures_by_provider) {
      const reasons = p.reasons.map((r) => `${r.reason} ${r.count}`).join(", ");
      lines.push(`  ${p.provider}: ${p.total} — ${reasons}`);
    }
  }
  if (report.providers.length) {
    lines.push("by provider:");
    for (const p of report.providers) {
      const fail = p.failures.length ? p.failures.map((r) => `${r.reason} ${r.count}`).join(", ") : "none";
      lines.push(`  ${p.provider}: ${fmtInt(p.starts)} start(s) · ${p.tokens === null ? "n/a" : fmtInt(p.tokens)} token(s) · failures: ${fail}`);
    }
  }
  const d = report.deepseek_direct;
  const pct = d.pct_of_cap === null ? "n/a" : `${d.pct_of_cap}%`;
  lines.push(`DeepSeek Direct spend: ${fmtUsd(d.spend_usd)} / ${fmtUsd(d.cap_usd)} cap (${pct}) · stop at ${fmtUsd(d.warn_usd)} · since ${d.budget_start} · all-time ${fmtUsd(d.all_time_usd)}${d.complete ? "" : ` · ${d.unpriced_rows} unpriced row(s)`}`);
  if (d.warning) lines.push(d.warning);
  return lines.join("\n");
}

export function formatSubject(report) {
  const from = report.window.from.slice(0, 16).replace("T", " ");
  const to = report.window.to.slice(11, 16);
  const merged = report.rows_merged;
  const per = report.tokens_per_merged_row === null ? "n/a" : fmtInt(report.tokens_per_merged_row);
  const stop = report.deepseek_direct.status === "stop" ? " [STOP DeepSeek Direct cap]" : "";
  return `RecordSeal loop scoreboard ${from}–${to}Z — ${report.lane_starts} starts · ${merged} merged · ${per} tok/merged${stop}`;
}

/** Send the report to gb through the ops-run ledgered notifier. Injectable for tests. */
export function sendReport({ subject, body, opsRoot = OPS_ROOT, exec = execFileSync } = {}) {
  const notifier = join(opsRoot, "bin", "gb-notify.mjs");
  if (!existsSync(notifier)) throw new Error(`gb-notify not found at ${notifier}`);
  const out = exec(process.execPath, [notifier, "--kind", "report", "--subject", subject], {
    input: body,
    encoding: "utf8",
    timeout: 180_000,
  });
  return { ok: true, notifier, output: String(out ?? "").trim() };
}

function psqlJson(dsn, sql) {
  let out;
  try {
    out = execFileSync("psql", [dsn, "-X", "-A", "-t", "-v", "ON_ERROR_STOP=1", "-c", sql], {
      encoding: "utf8",
      timeout: 30_000,
      maxBuffer: 64 * 1024 * 1024,
      stdio: ["ignore", "pipe", "pipe"],
    });
  } catch (error) {
    const detail = String(error.stderr ?? error.message ?? error).trim().split("\n").slice(-3).join(" ");
    throw new Error(`psql failed: ${detail.slice(0, 300)}`);
  }
  const text = String(out).trim();
  if (!text) return null;
  try { return JSON.parse(text); } catch (error) {
    throw new Error(`psql returned non-JSON: ${error.message} (${text.slice(0, 120)})`);
  }
}

export function queryEvents(dsn, sinceIso, untilIso) {
  const sql = `select coalesce(json_agg(row_to_json(t)), '[]'::json) from (
    select id, at, kind, row_id, from_state, to_state, outcome, reason, evidence
      from loop.events
     where at >= '${sinceIso}'::timestamptz and at < '${untilIso}'::timestamptz
       and kind in ('lane_spawn','lane_collect','transition','tick','kill')
       and not (kind = 'tick' and outcome = 'heartbeat')
     order by at, id
  ) t;`;
  return psqlJson(dsn, sql) ?? [];
}

export function queryProviderEvents(dsn, sinceIso, untilIso) {
  const sql = `select coalesce(json_agg(row_to_json(t)), '[]'::json) from (
    select kind, outcome, row_id, at, evidence
      from loop.events
     where kind = 'lane_spawn' and outcome = 'started'
       and row_id in (
         select distinct row_id from loop.events
          where at >= '${sinceIso}'::timestamptz and at < '${untilIso}'::timestamptz
            and row_id is not null
       )
       and at <= '${untilIso}'::timestamptz
     order by row_id, at
  ) t;`;
  return psqlJson(dsn, sql) ?? [];
}

export function queryDeepSeekSpend(dsn, budgetStart, untilIso, provider = DEEPSEEK_DIRECT_PROVIDER) {
  const safeProvider = String(provider).replace(/'/g, "''");
  const sql = `select json_build_object(
    'since_budget_start_usd', (select sum(usd)::text from loop.spend where provider = '${safeProvider}' and at >= '${budgetStart}'::timestamptz and at <= '${untilIso}'::timestamptz),
    'since_budget_start_rows', (select count(*) from loop.spend where provider = '${safeProvider}' and at >= '${budgetStart}'::timestamptz and at <= '${untilIso}'::timestamptz),
    'since_budget_start_unpriced', (select count(*) from loop.spend where provider = '${safeProvider}' and at >= '${budgetStart}'::timestamptz and at <= '${untilIso}'::timestamptz and usd is null),
    'all_time_usd', (select sum(usd)::text from loop.spend where provider = '${safeProvider}' and at <= '${untilIso}'::timestamptz),
    'all_time_rows', (select count(*) from loop.spend where provider = '${safeProvider}' and at <= '${untilIso}'::timestamptz),
    'all_time_unpriced', (select count(*) from loop.spend where provider = '${safeProvider}' and at <= '${untilIso}'::timestamptz and usd is null)
  );`;
  return psqlJson(dsn, sql);
}

function readAccounts() {
  try {
    const router = JSON.parse(readFileSync(join(OPS_ROOT, "docs", "state", "model-router.json"), "utf8"));
    return router?.accounts ?? null;
  } catch {
    return null;
  }
}

function parseArgs(argv) {
  const has = (name) => argv.includes(`--${name}`);
  const flag = (name, fallback = null) => {
    const i = argv.indexOf(`--${name}`);
    return i >= 0 && i + 1 < argv.length && !argv[i + 1].startsWith("--") ? argv[i + 1] : fallback;
  };
  return {
    help: has("help") || argv.includes("-h"),
    json: has("json"),
    send: has("send"),
    hours: flag("hours", "1"),
    now: flag("now", null),
    dsn: flag("dsn", process.env.LOOP_DB_URL || DEFAULT_DSN),
    budgetStart: flag("budget-start", process.env.DEEPSEEK_DIRECT_BUDGET_START || DEEPSEEK_DIRECT_BUDGET_START),
    cap: flag("cap", process.env.DEEPSEEK_DIRECT_CAP_USD || String(DEEPSEEK_DIRECT_CAP_USD)),
    warn: flag("warn", process.env.DEEPSEEK_DIRECT_WARN_USD || String(DEEPSEEK_DIRECT_WARN_USD)),
  };
}

const HELP = `usage: node bin/loop-throughput.mjs [--hours N] [--now ISO] [--json] [--send] [--dsn URL]
       [--budget-start ISO] [--cap USD] [--warn USD]

  --hours N       window length in hours (default 1)
  --now ISO       window end (default now); use with --hours for a reproducible run
  --json          machine-readable report
  --send          email the report to gb through ops-run/bin/gb-notify.mjs
  --dsn URL       loop Postgres DSN (default LOOP_DB_URL or ${DEFAULT_DSN})
  --budget-start  DeepSeek Direct budget start (default ${DEEPSEEK_DIRECT_BUDGET_START})
  --cap / --warn  DeepSeek Direct cap / stop threshold (default ${DEEPSEEK_DIRECT_CAP_USD} / ${DEEPSEEK_DIRECT_WARN_USD})
`;

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) { process.stdout.write(HELP); return 0; }
  const hours = Number(args.hours);
  if (!Number.isFinite(hours) || hours <= 0) {
    console.error(`loop-throughput: --hours must be a positive number, got ${JSON.stringify(args.hours)}`);
    return 2;
  }
  const nowMs = args.now ? Date.parse(args.now) : Date.now();
  if (!Number.isFinite(nowMs)) {
    console.error(`loop-throughput: --now is not a valid date, got ${JSON.stringify(args.now)}`);
    return 2;
  }
  const untilIso = new Date(nowMs).toISOString();
  const sinceIso = new Date(nowMs - hours * 3_600_000).toISOString();
  const budgetStartMs = Date.parse(args.budgetStart);
  if (!Number.isFinite(budgetStartMs)) {
    console.error(`loop-throughput: --budget-start is not a valid date, got ${JSON.stringify(args.budgetStart)}`);
    return 2;
  }
  const budgetStart = new Date(budgetStartMs).toISOString();
  let events;
  let providerEvents;
  let spend;
  try {
    events = queryEvents(args.dsn, sinceIso, untilIso);
    providerEvents = queryProviderEvents(args.dsn, sinceIso, untilIso);
    spend = queryDeepSeekSpend(args.dsn, budgetStart, untilIso);
  } catch (error) {
    console.error(`loop-throughput: cannot read the loop store — ${String(error.message).slice(0, 300)}`);
    return 2;
  }
  const report = buildScoreboard({
    events,
    providerEvents,
    readLog: (path) => {
      try { return readFileSync(path, "utf8"); } catch { return null; }
    },
    spend,
    accounts: readAccounts(),
    now: nowMs,
    hours,
    budget: { capUsd: args.cap, warnUsd: args.warn, budgetStart },
  });
  const text = formatText(report);
  if (args.json) console.log(JSON.stringify(report, null, 2));
  else console.log(text);
  if (args.send) {
    try {
      const sent = sendReport({ subject: formatSubject(report), body: `${text}\n` });
      console.error(sent.output || "gb-notify: sent");
    } catch (error) {
      console.error(`loop-throughput: send failed — ${String(error.message).slice(0, 300)}`);
      return 10;
    }
  }
  return 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exit(main());
}
