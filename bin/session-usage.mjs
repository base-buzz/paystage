#!/usr/bin/env node
/**
 * Total a day's token usage and cache share from the harness session logs (#1109).
 *
 *   node bin/session-usage.mjs                          # today, UTC
 *   node bin/session-usage.mjs --day 2026-12-14         # one UTC day
 *   node bin/session-usage.mjs --all                    # every retained day
 *   node bin/session-usage.mjs --write                  # materialize usage.v1.jsonl per session
 *   node bin/session-usage.mjs --sessions /path/to/sessions
 *   node bin/session-usage.mjs --json
 *
 * The source of truth is the provider's own usage block on each `assistant/message`.
 * `--write` materializes one `usage` event per model call into the session's own directory,
 * so a reader does not have to understand the message shape. `--write` never estimates and
 * never invents a record for a call that has no usage block.
 *
 * The `must not become` rule on the row is enforced by construction: there is no character
 * count and no token estimate anywhere in this reader. A session with no usage is an error,
 * not a zero.
 */
import { existsSync, statSync } from "node:fs";
import { dirname } from "node:path";

import {
  USAGE_LOG_NAME,
  defaultSessionsRoot,
  findSessionLogs,
  isValidDay,
  readSession,
  summarizeUsage,
  utcDay,
  writeUsageLog,
} from "./lib/session-usage.mjs";

const argv = process.argv.slice(2);
const has = (name) => argv.includes(`--${name}`);
const flag = (name, fallback = null) => {
  const index = argv.indexOf(`--${name}`);
  return index === -1 ? fallback : (argv[index + 1] ?? fallback);
};

if (has("help") || argv.includes("-h")) {
  console.log(`Usage: node bin/session-usage.mjs [--day YYYY-MM-DD] [--all] [--write] [--json]

  --day <date>     UTC day to total (default: today)
  --all            total every retained day instead of one
  --write          materialize one usage event per model call in each session directory
  --sessions <dir> session store (default: $DSH_HOME/sessions or ~/.dsh/sessions)
  --json           machine-readable summary
  --quiet          no human summary (with --write)
  --help           this text

The reader never estimates: prompt_tokens, prompt_cache_hit_tokens and completion_tokens
are the provider's own usage numbers. Cache share is cache-hit prompt tokens / whole prompt.
`);
  process.exit(0);
}

const root = flag("sessions", defaultSessionsRoot());
if (!existsSync(root)) {
  console.error(`session-usage: session store not found: ${root}`);
  process.exit(2);
}

const allLogs = findSessionLogs(root);
if (allLogs.length === 0) {
  console.error(`session-usage: no session.v4.jsonl[.zstd] under ${root}`);
  process.exit(2);
}

const day = flag("day", new Date().toISOString().slice(0, 10));
if (!has("all") && !isValidDay(day)) {
  console.error(`session-usage: --day must be YYYY-MM-DD (got ${JSON.stringify(day)})`);
  process.exit(2);
}
if (has("all") && has("day")) {
  console.error("session-usage: --all and --day are mutually exclusive");
  process.exit(2);
}

// A file last modified before the day began cannot contain a call on that day. This is
// the difference between reading one day and decompressing the whole 600 MB store.
const dayStart = Date.parse(`${day}T00:00:00Z`);
const logs = has("all") || has("write") ? allLogs : allLogs.filter((path) => {
  try {
    return statSync(path).mtimeMs >= dayStart;
  } catch {
    return true;
  }
});

let sessionsRead = 0;
const allUsage = [];
let writeErrors = 0;
let writtenFiles = 0;
let writtenEvents = 0;

for (const path of logs) {
  let session;
  try {
    session = readSession(path);
  } catch (error) {
    writeErrors += 1;
    console.error(`session-usage: ${path}: ${error instanceof Error ? error.message : String(error)}`);
    continue;
  }
  sessionsRead += 1;
  allUsage.push(...session.usage);

  if (has("write")) {
    try {
      // An inline event is already the harness's own record; rewriting it into a companion
      // would create a second event for the same call. Write only the calls it does not cover.
      const inlineSeqs = new Set(session.inline.map((record) => record.seq));
      const materialize = session.derived.filter((record) => !inlineSeqs.has(record.seq));
      const written = writeUsageLog(dirname(path), materialize);
      if (written) {
        writtenFiles += 1;
        writtenEvents += materialize.length;
      }
    } catch (error) {
      writeErrors += 1;
      console.error(`session-usage: cannot write ${USAGE_LOG_NAME} beside ${path}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
}

if (has("write")) {
  if (!has("quiet") && !has("json")) {
    console.log(`session-usage: wrote ${writtenEvents} usage event(s) to ${writtenFiles} ${USAGE_LOG_NAME} file(s) under ${root}`);
  }
  if (writeErrors > 0) process.exitCode = 1;
}

const selected = has("all") ? allUsage : allUsage.filter((record) => utcDay(record) === day);
const summary = summarizeUsage(selected);

const number = new Intl.NumberFormat("en-US");
const percent = (value) => (value === null ? "n/a" : `${value.toFixed(2)}%`);
const plural = (count, word) => `${number.format(count)} ${word}${count === 1 ? "" : "s"}`;

if (has("json")) {
  console.log(
    JSON.stringify(
      {
        day: has("all") ? null : day,
        all: has("all"),
        root,
        sessionLogs: logs.length,
        sessionsRead,
        sessionsWithUsage: new Set(selected.map((record) => record.session).filter(Boolean)).size,
        ...summary,
        write: has("write") ? { files: writtenFiles, events: writtenEvents, errors: writeErrors } : undefined,
      },
      null,
      2,
    ),
  );
} else if (!has("quiet") || !has("write")) {
  console.log(`Session token usage — ${has("all") ? "all retained days" : `${day} (UTC)`}`);
  console.log(`  ${plural(summary.calls, "call")} · ${plural(summary.sessions, "session")} · ${plural(sessionsRead, "session log")} read`);
  console.log(
    `  prompt ${number.format(summary.prompt_tokens)} · cache hit ${number.format(summary.prompt_cache_hit_tokens)} (${percent(summary.cache_share_pct)}) · cache write ${number.format(summary.prompt_cache_write_tokens)}`,
  );
  console.log(
    `  completion ${number.format(summary.completion_tokens)} · total ${number.format(summary.total_tokens)} · avg latency ${summary.average_latency_ms === null ? "n/a" : `${number.format(summary.average_latency_ms)} ms`}`,
  );
  const models = Object.entries(summary.models).sort((a, b) => b[1].calls - a[1].calls);
  for (const [model, row] of models.slice(0, 5)) {
    const share = row.prompt_tokens > 0 ? (row.cache_hit_tokens / row.prompt_tokens) * 100 : null;
    console.log(`  ${model} — ${plural(row.calls, "call")} · ${number.format(row.prompt_tokens)} prompt (${percent(share)} cached)`);
  }
  if (models.length > 5) console.log(`  … ${models.length - 5} more model(s)`);
}
