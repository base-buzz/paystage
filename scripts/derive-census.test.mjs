/**
 * The two things #498 must never lose:
 *
 *   1. an even-length median averages the two middles — the exact 3,142-vs-3,144 case;
 *   2. a disagreement between the published figure and the raw rows exits **10**, not 0.
 *
 * Run with `node --test scripts/derive-census.test.mjs` (also wired into `ci-local` and `ci.yml`).
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { gunzipSync } from "node:zlib";
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  compareCensus,
  deriveCheckedSellersCensus,
  deriveSupplyCensus,
  loadNetworkClassifications,
  median,
  upperMiddle,
} from "./lib/census.mjs";
import { PUBLISH_THRESHOLD, deriveOriginCensus } from "./lib/origin-categories.mjs";

const HERE = import.meta.dirname;

test("an even-length median averages the two middles: 3,140 + 3,144 = 3,142, not the upper middle 3,144", () => {
  assert.equal(median([3140, 3144]), 3142);
  assert.equal(median([3140, 3144], { round: true }), 3142);
  // The regression this row exists for: the old expression returns the wrong answer, and a test that
  // only checked the average would not show which bug was being avoided.
  assert.equal(upperMiddle([3140, 3144]), 3144);

  const probe = {
    verifiedOn: "2026-11-27",
    rows: [
      { host: "a.example", resource: "https://a.example/x", challenge_header_bytes: 3140 },
      { host: "b.example", resource: "https://b.example/x", challenge_header_bytes: 3144 },
    ],
  };
  const derived = deriveCheckedSellersCensus(probe);
  assert.equal(derived.headerBytes.median, 3142);
  assert.equal(derived.headerBytes.measured, 2);
});

test("the supply median follows the same rule when the sample length is even", () => {
  const snapshot = {
    measured_at: "2026-11-27T00:00:00.000Z",
    source: "https://example.test/discovery/resources",
    total_advertised: 2,
    payees: 1,
    items: [
      { resource: "https://a.example/x", network: "eip155:8453", amount: "3140000", payee: "0xabc", screened: "clear-of-lists" },
      { resource: "https://a.example/y", network: "eip155:8453", amount: "3144000", payee: "0xabc", screened: "clear-of-lists" },
    ],
  };
  const derived = deriveSupplyCensus(snapshot);
  assert.ok(Math.abs(derived.medianAskUsdc - 3.142) < 1e-12);
  assert.ok(Math.abs(derived.medianAskUsdc - 3.144) > 1e-3);
  assert.equal(derived.accepts, 2);
  assert.equal(derived.payees, 1);
});

test("the four networks in the 2026-12-15 supply snapshot classify so the snapshot derives", () => {
  const expected = {
    "eip155:57073": "mainnet",
    "cardano:mainnet": "mainnet",
    "eip155:99901": "mainnet",
    "hedera:testnet": "testnet",
  };
  const networks = loadNetworkClassifications();
  for (const [network, verdict] of Object.entries(expected)) {
    const entry = networks[network];
    assert.ok(entry, `${network} is missing from apps/console/src/lib/networks.json`);
    assert.equal(entry.verdict, verdict);
    assert.match(entry.source, /^https:\/\//);
    assert.match(entry.readOn, /^\d{4}-\d{2}-\d{2}$/);
    assert.ok(entry.evidence.trim().length > 10);
  }
  const snapshot = {
    measured_at: "2026-12-15T23:12:55.685Z",
    source: "https://example.test/discovery/resources",
    total_advertised: 4,
    payees: 1,
    items: Object.keys(expected).map((network, index) => ({
      resource: `https://a.example/${index}`,
      network,
      amount: "1000000",
      payee: "0xabc",
      screened: "clear-of-lists",
    })),
  };
  const derived = deriveSupplyCensus(snapshot);
  assert.equal(derived.accepts, 4);
  assert.deepEqual(derived.listingTotals, { all: 4, mainnet: 3, testnet: 1, unclassified: 0 });
});

test("compareCensus marks a 3,144 published median as disagreeing with rows that say 3,142", () => {
  const derived = { headerBytes: { measured: 2, median: 3142 } };
  const rows = compareCensus(derived, { headerBytes: { measured: 2, median: 3144 } }, "checked.");
  const medianRow = rows.find((row) => row.statistic === "checked.headerBytes.median");
  assert.ok(medianRow);
  assert.equal(medianRow.agree, false);
  assert.equal(medianRow.published, 3144);
  assert.equal(medianRow.derived, 3142);
});

test("the check exits 10 when the published median disagrees with the raw rows", () => {
  const dir = mkdtempSync(join(tmpdir(), "derive-census-test-"));
  try {
    const snapshotPath = join(dir, "2026-11-27.json");
    const snapshot = {
      measured_at: "2026-11-27T00:00:00.000Z",
      source: "https://example.test/discovery/resources",
      total_advertised: 2,
      rows: 2,
      payees: 1,
      networks: ["eip155:8453"],
      by_screening: { "clear-of-lists": 2 },
      items: [
        { resource: "https://a.example/x", network: "eip155:8453", amount: "3140000", payee: "0xabc", screened: "clear-of-lists" },
        { resource: "https://a.example/y", network: "eip155:8453", amount: "3144000", payee: "0xabc", screened: "clear-of-lists" },
      ],
    };
    writeFileSync(snapshotPath, JSON.stringify(snapshot));

    const derived = deriveSupplyCensus(snapshot);
    derived.snapshot = "2026-11-27.json";
    const published = {
      snapshot: "2026-11-27.json",
      measuredAt: derived.measuredAt,
      source: derived.source,
      supply: { ...derived, medianAskUsdc: 3144 },
    };
    const censusPath = join(dir, "census.generated.json");
    writeFileSync(censusPath, JSON.stringify(published));
    const cataloguePath = join(dir, "catalogue.json");
    writeFileSync(
      cataloguePath,
      JSON.stringify({
        snapshot: "2026-11-27.json",
        rows: derived.accepts,
        payees: derived.payees,
        totalAdvertised: derived.totalAdvertised,
      }),
    );

    const result = spawnSync("node", [join(HERE, "derive-census.mjs"), "--supply-only"], {
      cwd: join(HERE, ".."),
      encoding: "utf8",
      env: {
        ...process.env,
        PAYSTAGE_SUPPLY_FILE: snapshotPath,
        PAYSTAGE_CENSUS_PUBLISHED: censusPath,
        PAYSTAGE_CATALOGUE: cataloguePath,
      },
    });
    assert.equal(result.status, 10, `expected exit 10, got ${result.status}\n${result.stdout}\n${result.stderr}`);
    assert.match(result.stderr, /supply\.medianAskUsdc/);
    assert.match(result.stderr, /3,144/);
    assert.match(result.stderr, /3\.142/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the check exits 10 when the published POST-only count or price-shape map drifts (#466)", () => {
  const dir = mkdtempSync(join(tmpdir(), "derive-census-shapes-"));
  try {
    const supplyPath = join(HERE, "fixtures/supply/2026-11-24.json.gz");
    const probePath = join(HERE, "fixtures/checked-sellers-probe-2026-11-27.json.gz");
    const supply = JSON.parse(gunzipSync(readFileSync(supplyPath)).toString("utf8"));
    const probe = JSON.parse(gunzipSync(readFileSync(probePath)).toString("utf8"));

    const derivedSupply = deriveSupplyCensus(supply);
    derivedSupply.snapshot = "2026-11-24.json";
    const censusPath = join(dir, "census.generated.json");
    writeFileSync(
      censusPath,
      JSON.stringify({
        snapshot: "2026-11-24.json",
        measuredAt: derivedSupply.measuredAt,
        source: derivedSupply.source,
        supply: derivedSupply,
      }),
    );
    const cataloguePath = join(dir, "catalogue.json");
    writeFileSync(
      cataloguePath,
      JSON.stringify({
        snapshot: "2026-11-24.json",
        rows: derivedSupply.accepts,
        payees: derivedSupply.payees,
        totalAdvertised: derivedSupply.totalAdvertised,
      }),
    );

    const derivedChecked = deriveCheckedSellersCensus(probe);
    const checkedPath = join(dir, "checked-sellers.generated.json");
    writeFileSync(
      checkedPath,
      JSON.stringify({
        verifiedOn: derivedChecked.measuredAt,
        headerBytes: derivedChecked.headerBytes,
        denominators: derivedChecked.denominators,
        /* The two drifts this test exists for: a page that publishes 23 POST-only or 95 matched. */
        methodSplit: {
          ...derivedChecked.methodSplit,
          post: derivedChecked.methodSplit.post + 1,
          answered: derivedChecked.methodSplit.answered + 1,
        },
        priceShapes: { ...derivedChecked.priceShapes, matched: derivedChecked.priceShapes.matched - 1 },
      }),
    );

    const result = spawnSync("node", [join(HERE, "derive-census.mjs")], {
      cwd: join(HERE, ".."),
      encoding: "utf8",
      env: {
        ...process.env,
        PAYSTAGE_SUPPLY_FILE: supplyPath,
        PAYSTAGE_CENSUS_PUBLISHED: censusPath,
        PAYSTAGE_CATALOGUE: cataloguePath,
        PAYSTAGE_CHECKED_SELLERS_GENERATED: checkedPath,
        PAYSTAGE_CHECKED_SELLERS_JSON: probePath,
      },
    });
    assert.equal(result.status, 10, `expected exit 10, got ${result.status}\n${result.stdout}\n${result.stderr}`);
    assert.match(result.stderr, /checked\.methodSplit\.post/);
    assert.match(result.stderr, /checked\.priceShapes\.matched/);
    assert.match(result.stderr, /checked\.methodSplit\.answered/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

/**
 * #528: the drop condition is arithmetic. Under 80% coverage the derived reading must say `publishable: false`, so the
 * page renders the coverage failure instead of a distribution — not a table with a polite caveat.
 */
test("origin coverage under the 80% threshold is not publishable, and the counts still add up", () => {
  const rows = [];
  for (let i = 0; i < 7; i += 1) {
    rows.push({ url: `https://a${i}.example`, title: `Search API ${i}`, category: "search-web-retrieval" });
  }
  for (let i = 0; i < 3; i += 1) {
    rows.push({ url: `https://u${i}.example`, title: `Unknown ${i}`, category: "unclassified" });
  }
  const derived = deriveOriginCensus({
    date: "2026-11-28",
    model: "test-model",
    method: { batchSize: 10 },
    rows,
  });
  assert.equal(derived.denominator, 10);
  assert.equal(derived.classified, 7);
  assert.equal(derived.unclassified, 3);
  assert.equal(derived.coverage, 0.7);
  assert.equal(derived.publishable, false);
  assert.equal(derived.threshold, PUBLISH_THRESHOLD);
  assert.equal(derived.byCategory.reduce((sum, category) => sum + category.count, 0), derived.classified);
});

test("an origin in a category outside the taxonomy is an error, not silently counted as other", () => {
  assert.throws(
    () =>
      deriveOriginCensus({
        date: "2026-11-28",
        model: "test-model",
        method: { batchSize: 10 },
        rows: [{ url: "https://x.example", title: "x", category: "made-up-category" }],
      }),
    /outside the taxonomy/,
  );
});

