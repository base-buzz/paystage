/**
 * #1837 / R796 — the share map is derived from the newest host sweep, and a stale map is refused.
 *
 * The defect this pins: the share was measured under a 2026-12-02 fixture while the sweep kept
 * finding payees, so the published share described a market that had moved on. Offline; fixtures and
 * committed bytes only.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  SHARE_MAP_SCHEMA,
  ZERO_ADDRESS,
  deriveShareMap,
  findNewestDailySweep,
  shareMapProblems,
} from "./lib/share-map.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const COMMITTED = JSON.parse(readFileSync(join(ROOT, "apps/console/src/lib/share-map.generated.json"), "utf8"));
const WATCHLIST = JSON.parse(readFileSync(join(ROOT, "apps/console/src/lib/payto-watchlist.generated.json"), "utf8"));

const SWEEP_AT = "2026-12-19T01:36:24.818Z";
const sweep = (rows) => ({ at: SWEEP_AT, rows });
const row = (host, payTo, extra = {}) => ({ host, status: 402, payTo, acceptPayees: [payTo], ...extra });

test("the committed share map comes from the newest daily sweep and is publishable", () => {
  const newest = findNewestDailySweep(ROOT, "docs/state");
  assert.ok(newest, "no daily sweep committed");
  assert.deepEqual(shareMapProblems(COMMITTED, { newestSweep: newest }), []);
  assert.equal(COMMITTED.schema, SHARE_MAP_SCHEMA);
  assert.equal(COMMITTED.sources.sweep.file, newest.file);
  assert.equal(COMMITTED.coverage.evmAddresses, COMMITTED.addresses.length);
  assert.ok(COMMITTED.coverage.evmAddresses > WATCHLIST.addresses.length, "the map is not larger than the old fixture");
  assert.ok(COMMITTED.coverage.addedFromSweep > 0);
});

test("the map excludes the zero address and non-EVM strings, and unions the fixture", () => {
  const map = deriveShareMap({
    sweep: sweep([
      row("a.test", "0x1111111111111111111111111111111111111111"),
      row("b.test", ZERO_ADDRESS),
      row("c.test", "So11111111111111111111111111111111111111112"),
      row("d.test", "0x2222222222222222222222222222222222222222", { status: 404 }),
    ]),
    sweepFile: "docs/state/host-sweep-2026-12-19.json",
    watchlist: { addresses: [{ payTo: "0x3333333333333333333333333333333333333333", host: "old.test" }] },
  });
  const payees = map.addresses.map((entry) => entry.payTo.toLowerCase());
  assert.deepEqual(payees, [
    "0x1111111111111111111111111111111111111111",
    "0x3333333333333333333333333333333333333333",
  ]);
  assert.equal(map.sources.sweep.zeroAddressSeen, true);
  assert.equal(map.sources.sweep.nonEvmStrings, 1);
  assert.equal(map.coverage.retainedNotInSweep, 1);
  assert.deepEqual(shareMapProblems(map), []);
});

test("a map older than the newest sweep is stale", () => {
  const newest = findNewestDailySweep(ROOT, "docs/state");
  const stale = structuredClone(COMMITTED);
  stale.sources.sweep.at = "2026-12-01T00:00:00.000Z";
  const problems = shareMapProblems(stale, { newestSweep: newest });
  assert.ok(problems.some((problem) => /stale/.test(problem)), problems.join("\n"));
});

test("a map holding the zero address or a non-EVM entry is not publishable", () => {
  const withZero = structuredClone(COMMITTED);
  withZero.addresses.push({ payTo: ZERO_ADDRESS });
  withZero.coverage.evmAddresses += 1;
  assert.ok(shareMapProblems(withZero).some((problem) => /zero address/.test(problem)));

  const withSolana = structuredClone(COMMITTED);
  withSolana.addresses.push({ payTo: "So11111111111111111111111111111111111111112" });
  withSolana.coverage.evmAddresses += 1;
  assert.ok(shareMapProblems(withSolana).some((problem) => /not a Base-EVM address/.test(problem)));
});

test("a map with no floor statement is not publishable", () => {
  const noFloor = structuredClone(COMMITTED);
  noFloor.coverage.floor = false;
  assert.ok(shareMapProblems(noFloor).some((problem) => /floor/.test(problem)));
});
