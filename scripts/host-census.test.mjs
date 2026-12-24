/**
 * #1305 — the census host payee rows, offline.
 *
 * Pins the rules: lower-cased deduped payee_set, payee_count == payee_set length, top_payee is
 * the address with most resources, unknown hosts stay null rather than zero, a shared payee is
 * listed with its hostnames, payoutAddressShared is never read as a payee set, and the committed
 * artefact re-derives from the committed discovery snapshot.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";
import { deriveHostCensus, validateHostCensus } from "./lib/host-census.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const snapshot = JSON.parse(
  gunzipSync(readFileSync(join(ROOT, "data/discovery-index/2026-12-15.json.gz"))).toString("utf8"),
);
const censusHosts = JSON.parse(readFileSync(join(ROOT, "data/discovery-index/census-hosts-2026-12-15.json"), "utf8"));

function row(host, payees, index = "cdp") {
  return {
    index,
    url: `https://${host}/r/${Math.random().toString(16).slice(2)}`,
    host,
    accepts: payees.map((payTo) => ({ payTo, network: "eip155:8453", asset: "0x8335", amount: "1" })),
    payTo: payees[0] ?? null,
  };
}

test("#1305 a host row carries lower-cased payee_count, payee_set and top_payee", () => {
  const fixture = {
    at: "2026-12-15",
    rows: [
      row("alpha.example", ["0xAAA0000000000000000000000000000000000001"]),
      row("alpha.example", ["0xaaa0000000000000000000000000000000000001", "0xBBB0000000000000000000000000000000000002"]),
      row("alpha.example", ["0xbbb0000000000000000000000000000000000002", "0xCCC0000000000000000000000000000000000003"]),
      row("beta.example", ["0xAAA0000000000000000000000000000000000001"], "circle"),
    ],
  };
  const record = deriveHostCensus({
    snapshot: fixture,
    censusHosts: { hosts: ["alpha.example", "beta.example", "gamma.example"] },
    at: "2026-12-15",
  });
  assert.deepEqual(validateHostCensus(record), []);
  const alpha = record.rows.find((entry) => entry.host === "alpha.example");
  assert.equal(alpha.payee_count, 3);
  assert.deepEqual(alpha.payee_set, [
    "0xaaa0000000000000000000000000000000000001",
    "0xbbb0000000000000000000000000000000000002",
    "0xccc0000000000000000000000000000000000003",
  ]);
  assert.equal(alpha.top_payee, "0xaaa0000000000000000000000000000000000001", "tie breaks on address after resource count");
  const beta = record.rows.find((entry) => entry.host === "beta.example");
  assert.deepEqual(beta.payee_sources, ["circle"]);
  const gamma = record.rows.find((entry) => entry.host === "gamma.example");
  assert.equal(gamma.payee_count, null, "no source address is unknown, not zero payees");
  assert.equal(gamma.payee_set, null);
  assert.equal(gamma.top_payee, null);
  assert.equal(record.summary.hosts_with_payee_set, 2);
  assert.equal(record.summary.hosts_without_payee_set, 1);
  assert.equal(record.summary.hosts_with_multiple_payees, 1);
  assert.equal(record.summary.distinct_payees, 3);
  assert.equal(record.summary.shared_payees, 1);
  assert.deepEqual(record.shared_payees.map((entry) => [entry.payee, entry.host_count]), [
    ["0xaaa0000000000000000000000000000000000001", 2],
  ]);
});

test("#1305 a shared payee is visible across hostnames, and a boolean is not a payee set", () => {
  const record = deriveHostCensus({
    snapshot: {
      at: "2026-12-15",
      rows: [
        row("a.example", ["0x1111111111111111111111111111111111111111"]),
        row("b.example", ["0x1111111111111111111111111111111111111111"]),
      ],
    },
    censusHosts: ["a.example", "b.example"],
    at: "2026-12-15",
  });
  assert.equal(record.shared_payees.length, 1);
  assert.deepEqual(record.shared_payees[0].hosts, ["a.example", "b.example"]);
  assert.match(record.boundaries.payoutAddressShared, /not a payee_set/i);
  assert.match(record.boundaries.shared_payee, /not proof of the same operator or company/i);
  for (const entry of record.rows) {
    assert.equal("payoutAddressShared" in entry, false, "the observatory boolean is not carried as a payee set");
  }
});

test("#1305 the validator refuses a count that disagrees with its set, a stray boolean, or a stale shared list", () => {
  const base = deriveHostCensus({
    snapshot: {
      at: "2026-12-15",
      rows: [
        row("a.example", ["0x1111111111111111111111111111111111111111"]),
        row("b.example", ["0x1111111111111111111111111111111111111111"]),
      ],
    },
    censusHosts: ["a.example", "b.example"],
    at: "2026-12-15",
  });
  const broken = [
    { ...base, rows: base.rows.map((entry, i) => (i === 0 ? { ...entry, payee_count: 2 } : entry)) },
    { ...base, rows: base.rows.map((entry, i) => (i === 0 ? { ...entry, payee_set: ["0xAAA"] } : entry)) },
    { ...base, rows: base.rows.map((entry, i) => (i === 0 ? { ...entry, payoutAddressShared: true } : entry)) },
    { ...base, shared_payees: [] },
    { ...base, summary: { ...base.summary, shared_payees: 0 } },
  ];
  for (const mutant of broken) {
    assert.notDeepEqual(validateHostCensus(mutant), [], `expected a problem for ${JSON.stringify(mutant).slice(0, 120)}`);
  }
});

test("#1305 the committed host census re-derives from the committed snapshot and census", () => {
  const committed = JSON.parse(readFileSync(join(ROOT, "apps/console/src/lib/host-census.generated.json"), "utf8"));
  const expected = deriveHostCensus({
    snapshot,
    censusHosts,
    at: snapshot.at,
    hostSource: "data/discovery-index/census-hosts-2026-12-15.json",
    snapshotPath: "data/discovery-index/2026-12-15.json.gz",
  });
  assert.deepEqual(validateHostCensus(committed), []);
  assert.deepEqual(committed, expected);
  assert.equal(committed.summary.hosts, 5711);
  assert.ok(committed.summary.hosts_with_payee_set > 0);
  assert.ok(committed.rows.some((entry) => Array.isArray(entry.payee_set) && entry.payee_set.length > 1));
  assert.ok(committed.shared_payees.some((entry) => entry.host_count > 1));
  const central = committed.rows.find((entry) => entry.host === "centralcity.ai");
  assert.ok(central.payee_count >= 2);
  assert.equal(central.payee_count, central.payee_set.length);
});
