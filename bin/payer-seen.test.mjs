/**
 * #1125 — the fixture that decides whether "new" can be told apart from a rotation.
 *
 * The row's load-bearing claim is negative: **without the host sweep's `payTo` map, a first-ever payee and an
 * address rotation are the same observation.** So the first test builds the same settlement twice, once with a
 * previous payee on the host (a rotation) and once without (a first-ever), and asserts the two records and the
 * two surface sentences are identical. The second test adds the map and asserts they separate: the rotation is
 * `new-address` with the host and the previous address named; the first-ever is not.
 *
 * The rest covers the parts that would silently rot: `firstObservedAt` surviving a later run, the two labels
 * ("in this window" vs a date), and a forged `new-address` failing the check.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  ADDRESS_CHANGE,
  buildPayerSeen,
  firstObservedSentence,
  hostMapFromSweep,
  mergePayerAlertState,
} from "./lib/payer-seen-state.mjs";

const HERE = new URL(".", import.meta.url).pathname;
const FIX = join(HERE, "fixtures/payer-seen");
const SCRIPT = new URL("./payer-seen.mjs", import.meta.url).pathname;
const CHECK = new URL("./check-payer-seen.mjs", import.meta.url).pathname;

const A = "0x1111111111111111111111111111111111111111";
const B = "0x2222222222222222222222222222222222222222";
const C = "0x3333333333333333333333333333333333333333";
const NOW = "2026-12-14T00:00:00.000Z";
const WINDOW_START = "2026-11-14T00:00:00.000Z";

const read = (name) => JSON.parse(readFileSync(join(FIX, name), "utf8"));
const json = (name) => read(name);

function build({ previous, settlements, sweep, sweepFile }) {
  return buildPayerSeen({
    previous,
    settlements,
    sweepRows: sweep,
    sweepFile,
    sweepAt: NOW,
    now: NOW,
    windowStart: WINDOW_START,
    source: "file:test/fixtures/payer-seen/settlements-second.json",
    knownPayers: previous?.knownPayers ?? 11,
  });
}

test("without the map, a first-ever payee and a rotation are indistinguishable", () => {
  const settlements = json("settlements-second.json");
  const sweep = json("sweep-unmapped.json");
  const rotation = build({ previous: read("previous-a.json"), settlements, sweep, sweepFile: "test/fixtures/payer-seen/sweep-unmapped.json" });
  const firstEver = build({ previous: read("previous-empty.json"), settlements, sweep, sweepFile: "test/fixtures/payer-seen/sweep-unmapped.json" });

  assert.equal(rotation.payees[B].addressChange.kind, ADDRESS_CHANGE.UNMAPPED);
  assert.equal(firstEver.payees[B].addressChange.kind, ADDRESS_CHANGE.UNMAPPED);
  assert.equal(rotation.payees[B].addressChange.previousPayee, null);
  assert.equal(firstEver.payees[B].addressChange.previousPayee, null);
  assert.equal(
    firstObservedSentence(rotation.payees[B], { windowStart: WINDOW_START }),
    firstObservedSentence(firstEver.payees[B], { windowStart: WINDOW_START }),
  );
  assert.match(firstObservedSentence(rotation.payees[B], { windowStart: WINDOW_START }), /^First observed in this window · new \(unmapped\)/);
});

test("with the map, the rotation is new-address and the first-ever is not", () => {
  const settlements = json("settlements-second.json");
  const sweep = json("sweep-second.json");
  const rotation = build({ previous: read("previous-a.json"), settlements, sweep, sweepFile: "test/fixtures/payer-seen/sweep-second.json" });
  const firstEver = build({ previous: read("previous-empty.json"), settlements, sweep, sweepFile: "test/fixtures/payer-seen/sweep-second.json" });

  assert.equal(rotation.payees[B].addressChange.kind, ADDRESS_CHANGE.NEW_ADDRESS);
  assert.equal(rotation.payees[B].addressChange.host, "h.example");
  assert.equal(rotation.payees[B].addressChange.previousPayee, A);
  assert.equal(firstEver.payees[B].addressChange, null);
  assert.match(firstObservedSentence(rotation.payees[B], { windowStart: WINDOW_START }), /new-address — h\.example also served 0x1111/);
  assert.doesNotMatch(firstObservedSentence(firstEver.payees[B], { windowStart: WINDOW_START }), /new-address/);
  // C is mapped to a host no older payee served, so the map proves it is not a rotation.
  assert.equal(rotation.payees[C].addressChange, null);
});

test("firstObservedAt is preserved and lastObservedAt moves on a later run", () => {
  const previous = read("previous-a.json");
  const settlements = [
    ...json("settlements-second.json"),
    { ts: "2026-12-13T02:00:00.000Z", pay_to: A, payer: "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", amount_usdc: "0.003", tx_hash: "0x" + "4".repeat(64) },
  ];
  const next = build({ previous, settlements, sweep: json("sweep-second.json"), sweepFile: "test/fixtures/payer-seen/sweep-second.json" });
  assert.equal(next.payees[A].firstObservedAt, "2026-12-01T00:00:00.000Z");
  assert.equal(next.payees[A].lastObservedAt, "2026-12-13T02:00:00.000Z");
  assert.equal(next.payees[A].windowStart, "2026-11-14T00:00:00.000Z");
  assert.equal(next.payees[A].observations, 2);
  assert.equal(next.window.start, WINDOW_START);
  assert.equal(next.window.end, NOW);
  assert.equal(next.lastPayeeObservationAt, NOW);
  assert.equal(next.lastCheckedAt, previous.lastCheckedAt);
  assert.equal(next.lastPayerCheckAt, previous.lastCheckedAt);
});

test("a payee mapped by the sweep carries the host, and an unmapped sweep maps nothing", () => {
  const mapped = hostMapFromSweep(json("sweep-second.json"));
  assert.deepEqual([...mapped.byPayee.get(B)], ["h.example"]);
  assert.deepEqual([...mapped.byHost.get("j.example")], [C]);
  const unmapped = hostMapFromSweep(json("sweep-unmapped.json"));
  assert.equal(unmapped.byPayee.size, 0);
  assert.equal(unmapped.byHost.size, 0);
});

test("the hourly payer alert updates its own fields without erasing the per-payee record", () => {
  const previous = read("previous-a.json");
  const merged = mergePayerAlertState(previous, { lastCheckedAt: "2026-12-14T13:00:00.000Z", knownPayers: 12 });
  assert.equal(merged.lastCheckedAt, "2026-12-14T13:00:00.000Z");
  assert.equal(merged.lastPayerCheckAt, "2026-12-14T13:00:00.000Z");
  assert.equal(merged.knownPayers, 12);
  assert.deepEqual(merged.payees, previous.payees);
  assert.equal(merged.window.end, "2026-12-01T00:00:00.000Z");
  assert.deepEqual(mergePayerAlertState(null, { lastCheckedAt: "2026-12-14T13:00:00.000Z", knownPayers: 1 }), {
    lastCheckedAt: "2026-12-14T13:00:00.000Z",
    lastPayerCheckAt: "2026-12-14T13:00:00.000Z",
    knownPayers: 1,
  });
});

test("the sentence says a date when the first observation predates the window, and in-window otherwise", () => {
  const record = { firstObservedAt: "2026-12-01T00:00:00.000Z", addressChange: null };
  assert.equal(firstObservedSentence(record, { windowStart: "2026-12-13T00:00:00.000Z" }), "First observed 2026-12-01");
  assert.equal(firstObservedSentence(record, { windowStart: WINDOW_START }), "First observed in this window");
});

const run = (args) =>
  new Promise((resolve) => {
    execFile(process.execPath, [SCRIPT, ...args], { encoding: "utf8", timeout: 30_000 }, (error, stdout, stderr) => {
      resolve({ code: error?.code ?? 0, stdout, stderr });
    });
  });
const runCheck = (args) =>
  new Promise((resolve) => {
    execFile(process.execPath, [CHECK, ...args], { encoding: "utf8", timeout: 30_000 }, (error, stdout, stderr) => {
      resolve({ code: error?.code ?? 0, stdout, stderr });
    });
  });

test("--from writes the store, preserves the previous payee, and a read without --write changes nothing", async () => {
  const dir = mkdtempSync(join("/tmp", "payer-seen-"));
  const state = join(dir, "payers-seen.json");
  writeFileSync(state, readFileSync(join(FIX, "previous-a.json")));
  const before = readFileSync(state, "utf8");
  const dry = await run(["--state", state, "--from", join(FIX, "settlements-second.json"), "--sweep", join(FIX, "sweep-second.json"), "--now", NOW]);
  assert.equal(dry.code, 0, dry.stderr);
  assert.equal(readFileSync(state, "utf8"), before);
  assert.match(dry.stdout, /dry read/);

  const wrote = await run(["--state", state, "--from", join(FIX, "settlements-second.json"), "--sweep", join(FIX, "sweep-second.json"), "--now", NOW, "--write"]);
  assert.equal(wrote.code, 0, wrote.stderr);
  const next = JSON.parse(readFileSync(state, "utf8"));
  assert.equal(next.schema, 2);
  assert.equal(next.payees[A].firstObservedAt, "2026-12-01T00:00:00.000Z");
  assert.equal(next.payees[B].addressChange.kind, ADDRESS_CHANGE.NEW_ADDRESS);
  assert.equal(next.window.end, NOW);
  assert.equal(next.lastCheckedAt, read("previous-a.json").lastCheckedAt);
});

test("the check passes a built store and fails a new-address with no host evidence", async () => {
  const dir = mkdtempSync(join("/tmp", "payer-seen-check-"));
  const good = join(dir, "good.json");
  const built = build({ previous: read("previous-a.json"), settlements: json("settlements-second.json"), sweep: json("sweep-second.json"), sweepFile: "test/fixtures/payer-seen/sweep-second.json" });
  writeFileSync(good, JSON.stringify(built));
  const ok = await runCheck(["--state", good]);
  assert.equal(ok.code, 0, ok.stderr);

  // `payer-alert` checks the same file later without extending the payee window; later must not be a finding.
  const later = join(dir, "later.json");
  const afterAlert = JSON.parse(JSON.stringify(built));
  afterAlert.lastCheckedAt = "2026-12-14T13:00:00.000Z";
  writeFileSync(later, JSON.stringify(afterAlert));
  const laterCheck = await runCheck(["--state", later]);
  assert.equal(laterCheck.code, 0, laterCheck.stderr);

  const forged = join(dir, "forged.json");
  const broken = JSON.parse(JSON.stringify(built));
  broken.payees[B].addressChange = { kind: ADDRESS_CHANGE.NEW_ADDRESS, evidence: "a-date-coincidence", host: "h.example", previousPayee: null, sweep: "x" };
  writeFileSync(forged, JSON.stringify(broken));
  const bad = await runCheck(["--state", forged]);
  assert.equal(bad.code, 10);
  assert.match(bad.stderr, /new-address without same-host-sweep evidence/);
});
