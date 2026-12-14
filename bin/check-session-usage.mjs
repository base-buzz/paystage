#!/usr/bin/env node
/**
 * A session that logs model calls must carry a usage event for every one of them (#1109).
 *
 *   node bin/check-session-usage.mjs                     # the local harness store
 *   node bin/check-session-usage.mjs --sessions <dir>
 *   node bin/check-session-usage.mjs --fixtures <dir>    # committed fixtures, for CI
 *   node bin/check-session-usage.mjs --json
 *
 * Exit 0 every model call has a usage event · 1 a call is uncovered or a record is invalid ·
 * 2 the store or fixture tree is missing or unreadable.
 *
 * "Has a usage event" means one of:
 *   - a `{"type":"usage"}` event in the session log itself, or
 *   - a record in the session's `usage.v1.jsonl` companion (created by `--write`).
 *
 * A usage block on the assistant message is the source the event is derived from; it does
 * not satisfy the check on its own, because the row asks for an event a reader can total
 * without knowing the message shape. The failure names the command that fixes it.
 */
import { existsSync } from "node:fs";

import { checkSessions, defaultSessionsRoot } from "./lib/session-usage.mjs";

const argv = process.argv.slice(2);
const has = (name) => argv.includes(`--${name}`);
const flag = (name, fallback = null) => {
  const index = argv.indexOf(`--${name}`);
  return index === -1 ? fallback : (argv[index + 1] ?? fallback);
};

if (has("help") || argv.includes("-h")) {
  console.log(`Usage: node bin/check-session-usage.mjs [--sessions <dir> | --fixtures <dir>] [--json]

  --sessions <dir>  session store (default: $DSH_HOME/sessions or ~/.dsh/sessions)
  --fixtures <dir>  check a committed fixture tree instead of the live store
  --json            machine-readable result
  --help            this text

Exit 0 every model call is covered · 1 uncovered call or invalid usage event · 2 unreadable.
`);
  process.exit(0);
}

const fixtures = flag("fixtures", null);
const sessionsFlag = flag("sessions", null);
if (fixtures !== null && sessionsFlag !== null) {
  console.error("check-session-usage: --fixtures and --sessions are mutually exclusive");
  process.exit(2);
}
const root = fixtures ?? sessionsFlag ?? defaultSessionsRoot();
if (!existsSync(root)) {
  console.error(`check-session-usage: not found: ${root}`);
  process.exit(2);
}

const result = checkSessions(root);
const payload = {
  root,
  fixtures: fixtures !== null,
  logs: result.logs,
  sessions: result.sessions,
  modelCalls: result.modelCalls,
  usageEvents: result.usageEvents,
  problems: result.problems,
};

if (has("json")) {
  console.log(JSON.stringify(payload, null, 2));
} else if (result.problems.length === 0) {
  console.log(
    `check-session-usage: ${result.logs} session log(s), ${result.modelCalls} model call(s), ${result.usageEvents} usage event(s) — every call covered`,
  );
} else {
  console.error(
    `check-session-usage: ${result.problems.length} problem(s) across ${result.logs} session log(s) · ${result.modelCalls} model call(s), ${result.usageEvents} usage event(s)`,
  );
  for (const problem of result.problems) console.error(`  ${problem}`);
}

process.exit(result.problems.length === 0 ? 0 : 1);
