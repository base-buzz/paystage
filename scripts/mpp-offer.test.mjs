/**
 * #1623 — the MPP offer class, offline.
 *
 * Pins the rules: the probe's pass-2 class wins over the first pass, "none-or-unclassified" is
 * published as `unclassified` (unknown, never a fourth market), a host's class is its strongest
 * one while every class count stays visible, the census match is exact host then registrable
 * domain, and the 8 mpp-only hosts outside the census are the ones the record names.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  MPP_OFFER_CLASSES,
  MPP_OFFER_SCHEMA,
  censusHostSet,
  censusMatch,
  classCounts,
  deriveMppOffer,
  finalClass,
  hostRows,
  missedDomains,
  registrableDomain,
  validateMppOffer,
} from "./lib/mpp-offer.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const PROBE = JSON.parse(readFileSync(join(ROOT, "data/mpp-offer/2026-12-18/r601-probe.json"), "utf8"));
const CENSUS = JSON.parse(readFileSync(join(ROOT, "data/discovery-index/census-hosts-2026-12-15.json"), "utf8"));
const PAYTO = JSON.parse(readFileSync(join(ROOT, "docs/state/census-payto-2026-12-18.json"), "utf8"));
const RECORD = JSON.parse(readFileSync(join(ROOT, "apps/console/src/lib/mpp-offer.generated.json"), "utf8"));
const HOSTS = censusHostSet([CENSUS.hosts, PAYTO.rows]);

const row = (id, host, className, pass2 = null) => ({ id, host, class: className, pass2 });

test("#1623 the pass-2 class wins, and no-challenge is unclassified", () => {
  assert.equal(finalClass(row("a", "a.example", "none-or-unclassified")), "unclassified");
  assert.equal(
    finalClass(row("a", "a.example", "none-or-unclassified", { finalClass: "mpp-only:(pass2)" })),
    "mpp-only",
    "a second pass with a valid body moved it to a 402, so it is mpp-only",
  );
  assert.equal(finalClass(row("a", "a.example", "both", { finalClass: null })), "both", "a pass 2 that resolved nothing keeps the first class");
  assert.equal(finalClass({}), "unclassified", "a row with no class is unknown, not mpp-only");
  assert.throws(() => classCounts([row("a", "a.example", "made-up")]), /unknown class/);
});

test("#1623 the committed probe is 54 mpp-only, 15 both, 1 x402-only and 73 unclassified", () => {
  const counts = classCounts(PROBE.results);
  assert.deepEqual(counts, { "mpp-only": 54, both: 15, "x402-only": 1, unclassified: 73 });
  assert.equal(PROBE.results.length, 143);
  assert.equal(Object.values(counts).reduce((a, b) => a + b, 0), 143);
});

test("#1623 a host's class is its strongest one and a mixed host keeps every count", () => {
  const results = [
    row("a", "mixed.example", "none-or-unclassified"),
    row("b", "mixed.example", "mpp-only"),
    row("c", "mixed.example", "none-or-unclassified"),
    row("d", "plain.example", "both"),
  ];
  const rows = hostRows(results, new Set(["plain.example"]));
  const mixed = rows.find((entry) => entry.host === "mixed.example");
  assert.equal(mixed.mpp, "mpp-only", "both > mpp-only > x402-only > unclassified; no `both` here");
  assert.deepEqual(mixed.classes, { "mpp-only": 1, both: 0, "x402-only": 0, unclassified: 2 });
  assert.equal(mixed.service_count, 3);
  assert.equal(mixed.census_match, "absent");
  assert.equal(rows.find((entry) => entry.host === "plain.example").census_match, "exact");
  const all = hostRows([row("a", "x.example", "both"), row("b", "x.example", "mpp-only")], new Set());
  assert.equal(all[0].mpp, "both", "both is the strongest class");
});

test("#1623 the census match is exact host, then registrable domain, with the multi-tenant rule", () => {
  const hosts = new Set(["api.paywithlocus.com", "seller.tenant.workers.dev"]);
  assert.equal(censusMatch("api.paywithlocus.com", hosts), "exact");
  assert.equal(censusMatch("other.paywithlocus.com", hosts), "sibling");
  assert.equal(censusMatch("seller.tenant.workers.dev", hosts), "exact");
  assert.equal(
    censusMatch("other.tenant.workers.dev", hosts),
    "absent",
    "under a multi-tenant suffix the whole head is the tenant, so another head is another domain",
  );
  assert.equal(censusMatch("unrelated.workers.dev", hosts), "absent", "another tenant is another domain");
  assert.equal(censusMatch("nowhere.example", hosts), "absent");
  assert.equal(registrableDomain("a.b.example.co.uk"), "co.uk", "no public-suffix list: the last two labels, as the census builder does");
});

test("#1623 the 8 mpp-only hosts the x402 census does not hold are named, not inferred", () => {
  const missed = missedDomains(PROBE.results, HOSTS);
  assert.deepEqual(missed, [
    "api.onkernel.com",
    "codestorage.mpp.tempo.xyz",
    "goflightlabs.mpp.tempo.xyz",
    "kicksdb.mpp.tempo.xyz",
    "millionverifier.mpp.tempo.xyz",
    "mpp.doma.xyz",
    "rox.mpp.tempo.xyz",
    "storage.mpp.tempo.xyz",
  ]);
  assert.deepEqual([...RECORD.census.missed].sort(), missed, "the record names exactly these hosts");
  assert.equal(new Set(missed).size, missed.length);
  for (const host of missed) assert.equal(RECORD.host_rows.find((entry) => entry.host === host)?.census_match, "absent");
});

test("#1623 the committed record re-derives from the committed probe and census", () => {
  const derived = deriveMppOffer({ probe: PROBE, hostLists: [CENSUS.hosts, PAYTO.rows], at: "2026-12-18" });
  assert.equal(derived.schema, MPP_OFFER_SCHEMA);
  assert.deepEqual(derived, RECORD);
  assert.deepEqual(validateMppOffer(derived), []);
});

test("#1623 the record refuses a class count that does not sum, a duplicate host or a fake missed domain", () => {
  const copy = () => JSON.parse(JSON.stringify(RECORD));
  const badSum = copy();
  badSum.classes["mpp-only"] += 1;
  assert.ok(validateMppOffer(badSum).some((problem) => /classes sum/.test(problem)), "a split that does not add up is refused");

  const dup = copy();
  dup.host_rows.push(dup.host_rows[0]);
  dup.hosts = dup.host_rows.length;
  assert.ok(validateMppOffer(dup).some((problem) => /duplicate host row/.test(problem)));

  const fakeMissed = copy();
  fakeMissed.census.missed = [...fakeMissed.census.missed, "api.aisa.one"];
  assert.ok(validateMppOffer(fakeMissed).some((problem) => /not absent from the census/.test(problem)), "a missed domain the census holds is refused");

  const unknownClass = copy();
  unknownClass.host_rows[0].mpp = "maybe";
  assert.ok(validateMppOffer(unknownClass).some((problem) => /unknown mpp class/.test(problem)));

  const allHosts = new Set(RECORD.host_rows.map((entry) => entry.host));
  for (const name of MPP_OFFER_CLASSES) assert.ok(MPP_OFFER_CLASSES.includes(name));
  assert.ok(allHosts.size === RECORD.hosts);
});

test("#1623 a changed census re-derives a different missed set, so the guard has something to fail on", () => {
  const widened = new Set([...HOSTS, "mpp.doma.xyz"]);
  const missed = missedDomains(PROBE.results, widened);
  assert.equal(missed.length, 7);
  assert.ok(!missed.includes("mpp.doma.xyz"));
  assert.notDeepEqual(missed, RECORD.census.missed);
});
