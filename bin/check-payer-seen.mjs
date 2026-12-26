#!/usr/bin/env node
/**
 * The per-payee observation record must be checkable, not just present (#1125).
 *
 *   node bin/check-payer-seen.mjs
 *   node bin/check-payer-seen.mjs --state test/fixtures/payer-seen/rotation.json --json
 *
 * It reads `docs/state/payers-seen.json` and fails when a record cannot support the label the board prints:
 *
 *   - every payee has `firstObservedAt`, `lastObservedAt`, `windowStart` and `source`;
 *   - `windowStart <= firstObservedAt <= lastObservedAt`;
 *   - `new-address` carries `evidence: same-host-sweep`, a host, and a `previousPayee` that exists and whose
 *     `hosts` include that host — a rotation is a host the old address also served, never a date coincidence;
 *   - `new (unmapped)` has no mapped host (the label means the sweep cannot place the address);
 *   - the top-level window ends at `lastCheckedAt` and the source is non-empty.
 *
 * Exit 0 clean · 10 findings printed · 2 the state cannot be read.
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { ADDRESS_CHANGE, PAYER_SEEN_SCHEMA } from "./lib/payer-seen-state.mjs";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const argv = process.argv.slice(2);
const AS_JSON = argv.includes("--json");
const STATE = (() => {
  const i = argv.indexOf("--state");
  return i > -1 && argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[i + 1] : join(ROOT, "docs/state/payers-seen.json");
})();

if (!existsSync(STATE)) {
  console.error(`check-payer-seen: ${STATE} does not exist — run bin/payer-seen.mjs --write first`);
  process.exit(2);
}
let state;
try {
  state = JSON.parse(readFileSync(STATE, "utf8"));
} catch (error) {
  console.error(`check-payer-seen: ${STATE} is not readable JSON — ${error.message}`);
  process.exit(2);
}

const findings = [];
const at = (v) => (v ? Date.parse(v) : NaN);
const add = (payee, field, message) => findings.push({ payee, field, message });

if (state?.schema !== PAYER_SEEN_SCHEMA) add(null, "schema", `schema is ${state?.schema ?? "missing"}, expected ${PAYER_SEEN_SCHEMA}`);
if (!state?.window?.start || !Number.isFinite(at(state.window.start))) add(null, "window.start", "window.start is missing or not a date");
if (!state?.window?.end || !Number.isFinite(at(state.window.end))) add(null, "window.end", "window.end is missing or not a date");
if (!Number.isFinite(at(state?.lastPayeeObservationAt))) {
  add(null, "lastPayeeObservationAt", "lastPayeeObservationAt is missing or not a date — the payee window has no clock of its own");
} else if (state.lastPayeeObservationAt !== state?.window?.end) {
  add(null, "lastPayeeObservationAt", "lastPayeeObservationAt does not equal window.end — the payee clock and the window would drift");
}
if (typeof state?.window?.source !== "string" || !state.window.source.trim()) add(null, "window.source", "window.source is empty");
if (!state?.payees || typeof state.payees !== "object" || Array.isArray(state.payees)) {
  add(null, "payees", "payees is not an object keyed by address");
}

const payees = state?.payees && typeof state.payees === "object" && !Array.isArray(state.payees) ? state.payees : {};
for (const [payee, record] of Object.entries(payees)) {
  if (!/^0x[0-9a-f]{40}$/.test(payee)) add(payee, "key", "payee key is not a lowercase Base address");
  if (!record || typeof record !== "object") {
    add(payee, "record", "record is not an object");
    continue;
  }
  for (const field of ["firstObservedAt", "lastObservedAt", "windowStart"]) {
    if (!Number.isFinite(at(record[field]))) add(payee, field, `${field} is missing or not a date`);
  }
  if (typeof record.source !== "string" || !record.source.trim()) add(payee, "source", "source is empty");
  const first = at(record.firstObservedAt);
  const last = at(record.lastObservedAt);
  const start = at(record.windowStart);
  if (Number.isFinite(first) && Number.isFinite(last) && first > last) add(payee, "lastObservedAt", "firstObservedAt is after lastObservedAt");
  if (Number.isFinite(first) && Number.isFinite(start) && start > first) add(payee, "windowStart", "windowStart is after firstObservedAt — the record claims a first observation before its own window");

  const change = record.addressChange;
  if (change && change.kind === ADDRESS_CHANGE.NEW_ADDRESS) {
    if (change.evidence !== "same-host-sweep") add(payee, "addressChange.evidence", "new-address without same-host-sweep evidence");
    if (!change.host) add(payee, "addressChange.host", "new-address without the host it was served on");
    if (!change.previousPayee) add(payee, "addressChange.previousPayee", "new-address without the previous payee");
    else if (!payees[change.previousPayee]) add(payee, "addressChange.previousPayee", `new-address names ${change.previousPayee}, which is not in the store`);
    else if (change.host && !(payees[change.previousPayee].hosts ?? []).includes(change.host)) {
      add(payee, "addressChange.host", `new-address names ${change.host}, but ${change.previousPayee} was not observed on it`);
    }
  }
  if (change && change.kind === ADDRESS_CHANGE.UNMAPPED) {
    if ((record.hosts ?? []).length > 0) add(payee, "addressChange", "new (unmapped) is set, but the store has a mapped host for the payee");
  }
  if (change && change.kind && change.kind !== ADDRESS_CHANGE.NEW_ADDRESS && change.kind !== ADDRESS_CHANGE.UNMAPPED) {
    add(payee, "addressChange.kind", `unknown addressChange kind ${JSON.stringify(change.kind)}`);
  }
}

if (AS_JSON) {
  console.log(JSON.stringify({ ok: findings.length === 0, state: STATE, payees: Object.keys(payees).length, findings }, null, 2));
} else if (findings.length === 0) {
  console.log(`check-payer-seen: clean — ${Object.keys(payees).length} payee record(s), window ${state.window.start} → ${state.window.end}`);
} else {
  for (const f of findings) console.error(`check-payer-seen: ${f.payee ?? "<state>"} · ${f.field} — ${f.message}`);
  console.error(`check-payer-seen: ${findings.length} finding(s) in ${Object.keys(payees).length} payee record(s)`);
}
process.exit(findings.length === 0 ? 0 : 10);
