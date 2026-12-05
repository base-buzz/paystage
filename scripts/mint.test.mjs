/**
 * The #661 guard: `mint` may not price anything it cannot read.
 *
 * The row's whole promise is "one review screen, no wizard" — so the tests pin the review screen
 * (every rejection named), the money conversion (exact atomic USDC, no floats), the refusals (missing
 * price, missing description, duplicate name, unparseable/over-precise/negative price) and the write
 * boundary (dry-run writes nothing; a real run writes exactly one directory).
 *
 * Offline and stdlib only: the fixture catalogue is committed, and the CLI runs on a temp `--out`.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import {
  parsePrice,
  planCatalogue,
  renderDiff,
  rowsFromCatalogue,
  atomicToUsdc,
} from "./lib/mint.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, "..");
const MINT = join(ROOT, "scripts", "mint.mjs");
const FIXTURE = join(ROOT, "scripts", "fixtures", "mint-catalogue.csv");
const fixtureText = readFileSync(FIXTURE, "utf8");

function tempDir() {
  return mkdtempSync(join(tmpdir(), "mint-test-"));
}

function runCli(args, cwd) {
  return spawnSync(process.execPath, [MINT, ...args], { cwd, encoding: "utf8" });
}

test("prices become exact atomic USDC strings, and nothing is rounded", () => {
  assert.deepEqual(parsePrice("$0.05"), { ok: true, atomic: "50000", usdc: "0.05" });
  assert.deepEqual(parsePrice("1.25"), { ok: true, atomic: "1250000", usdc: "1.25" });
  assert.deepEqual(parsePrice("0.001"), { ok: true, atomic: "1000", usdc: "0.001" });
  assert.deepEqual(parsePrice("5"), { ok: true, atomic: "5000000", usdc: "5" });
  assert.deepEqual(parsePrice("$ 0.010 USDC"), { ok: true, atomic: "10000", usdc: "0.01" });
  assert.deepEqual(parsePrice(0.05), { ok: true, atomic: "50000", usdc: "0.05" });
  assert.equal(atomicToUsdc("50000"), "0.05");
});

test("an unpriceable item is refused with a reason, never defaulted", () => {
  for (const [value, pattern] of [
    ["", /missing price/],
    [undefined, /missing price/],
    ["free", /unparseable price/],
    ["TBD", /unparseable price/],
    ["1,000", /unparseable price/],
    ["0", /price is zero/],
    ["-1.00", /negative price/],
    ["0.0000001", /7 decimal places/],
  ]) {
    const parsed = parsePrice(value);
    assert.equal(parsed.ok, false, `expected ${JSON.stringify(value)} to be refused`);
    assert.match(parsed.reason, pattern);
  }
});

test("the fixture plans 3 listed items and 6 refusals, with atomic amounts", () => {
  const rows = rowsFromCatalogue(fixtureText, FIXTURE);
  const plan = planCatalogue(rows, { payTo: null });

  assert.deepEqual(
    plan.listed.map((item) => item.name),
    ["Market Snapshot", "Court Filing Lookup", "Weather History"],
  );
  assert.deepEqual(
    plan.listed.map((item) => item.priceAtomic),
    ["50000", "1250000", "1000"],
  );
  assert.equal(plan.refused.length, 6);

  const reasons = plan.refused.map((refusal) => refusal.reason);
  assert.ok(reasons.some((reason) => /missing price/.test(reason)));
  assert.ok(reasons.some((reason) => /missing description/.test(reason)));
  assert.ok(reasons.some((reason) => /unparseable price/.test(reason)));
  assert.ok(reasons.some((reason) => /7 decimal places/.test(reason)));
  assert.ok(reasons.some((reason) => /negative price/.test(reason)));
  assert.ok(reasons.some((reason) => /duplicate name/.test(reason)));
});

test("a duplicate name keeps the first route and refuses the later one", () => {
  const rows = rowsFromCatalogue(fixtureText, FIXTURE);
  const plan = planCatalogue(rows);
  const duplicates = plan.refused.filter((refusal) => /duplicate name/.test(refusal.reason));

  assert.equal(duplicates.length, 1);
  assert.equal(duplicates[0].name, "Market Snapshot");
  assert.match(duplicates[0].reason, /already listed from row 2/);
  assert.equal(plan.listed.filter((item) => item.name === "Market Snapshot").length, 1);
});

test("two names that slug to the same route path are refused, not silently merged", () => {
  const rows = [
    { name: "A B", description: "first", price: "0.01", at: "row 2" },
    { name: "A-B", description: "second", price: "0.02", at: "row 3" },
  ];
  const plan = planCatalogue(rows);
  assert.equal(plan.listed.length, 1);
  assert.equal(plan.refused.length, 1);
  assert.match(plan.refused[0].reason, /route path \/catalogue\/a-b collides/);
});

test("the diff names every rejection, its row and its reason", () => {
  const rows = rowsFromCatalogue(fixtureText, FIXTURE);
  const plan = planCatalogue(rows);
  const diff = renderDiff(plan, { source: "mint-catalogue.csv", outDir: "out", dryRun: true });

  assert.match(diff, /WILL LIST \(3\)/);
  assert.match(diff, /REFUSED \(6\) — never priced at a default/);
  assert.match(diff, /TOTAL 3 listed · 6 refused/);
  assert.match(diff, /DRY RUN — nothing written/);
  for (const refusal of plan.refused) {
    assert.ok(diff.includes(refusal.reason), `diff is missing the reason for ${refusal.name}`);
    if (refusal.name !== null) assert.ok(diff.includes(refusal.name), `diff is missing ${refusal.name}`);
    assert.ok(diff.includes(`(${refusal.at})`), `diff is missing ${refusal.at}`);
  }
});

test("--dry-run prints the diff and writes nothing", () => {
  const dir = tempDir();
  const out = join(dir, "out");
  const result = runCli([FIXTURE, "--out", out, "--dry-run"], dir);

  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /TOTAL 3 listed · 6 refused/);
  assert.match(result.stdout, /DRY RUN — nothing written/);
  assert.equal(existsSync(out), false);
  assert.deepEqual(readdirSync(dir), []);
});

test("without --dry-run the write is exactly one directory with the three outputs", () => {
  const dir = tempDir();
  const out = join(dir, "out");
  const result = runCli([FIXTURE, "--out", out], dir);

  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /WRITE .*out/);
  assert.deepEqual(readdirSync(dir), ["out"]);
  assert.deepEqual(readdirSync(out).sort(), ["manifest.json", "refusals.json", "routes.json"]);

  const routes = JSON.parse(readFileSync(join(out, "routes.json"), "utf8"));
  const refusals = JSON.parse(readFileSync(join(out, "refusals.json"), "utf8"));
  const manifest = JSON.parse(readFileSync(join(out, "manifest.json"), "utf8"));

  assert.equal(routes.format, "paystage.mint.routes/1");
  assert.equal(routes.routes.length, 3);
  assert.equal(routes.routes[0].path, "/catalogue/market-snapshot");
  assert.equal(routes.routes[0].accepts[0].amount, "50000");
  assert.equal(routes.routes[0].accepts[0].asset, "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913");
  assert.equal(routes.routes[0].accepts[0].network, "eip155:8453");

  assert.equal(refusals.count, 6);
  assert.equal(refusals.refusals.length, 6);
  assert.equal(manifest.counts.listed, 3);
  assert.equal(manifest.counts.refused, 6);
  assert.equal(manifest.counts.total, 9);

  // No refused item acquired a price or a route.
  const serialised = JSON.stringify(routes);
  for (const refused of refusals.refusals) {
    if (refused.name !== null && refused.name !== "Market Snapshot") {
      assert.equal(serialised.includes(`"${refused.name}"`), false, `${refused.name} was listed despite refusal`);
    }
  }
});

test("--pay-to lands on every accepts entry; a malformed address refuses the run", () => {
  const dir = tempDir();
  const payTo = "0x209693Bc6afc0C5328bA36FaF03C514EF312287C";
  const ok = runCli([FIXTURE, "--out", join(dir, "out"), "--pay-to", payTo], dir);
  assert.equal(ok.status, 0, ok.stderr);
  const routes = JSON.parse(readFileSync(join(dir, "out", "routes.json"), "utf8"));
  for (const route of routes.routes) assert.equal(route.accepts[0].payTo, payTo);

  const bad = runCli([FIXTURE, "--out", join(dir, "out2"), "--pay-to", "0xnot-an-address"], dir);
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /--pay-to must be a 0x-prefixed/);
  assert.equal(existsSync(join(dir, "out2")), false);
});

test("an existing --out is never overwritten", () => {
  const dir = tempDir();
  const out = join(dir, "out");
  const first = runCli([FIXTURE, "--out", out], dir);
  assert.equal(first.status, 0, first.stderr);
  const before = readFileSync(join(out, "routes.json"), "utf8");

  const second = runCli([FIXTURE, "--out", out], dir);
  assert.equal(second.status, 1);
  assert.match(second.stderr, /refusing to overwrite existing path/);
  assert.equal(readFileSync(join(out, "routes.json"), "utf8"), before);
});

test("a catalogue with nothing listable writes no directory and exits 1", () => {
  const dir = tempDir();
  const catalogue = join(dir, "all-bad.csv");
  writeFileSync(catalogue, "name,description,price\nUnpriced,No price here,\n", "utf8");
  const out = join(dir, "out");
  const result = runCli([catalogue, "--out", out], dir);

  assert.equal(result.status, 1);
  assert.match(result.stdout, /NOTHING TO LIST — nothing written/);
  assert.match(result.stderr, /nothing to list/);
  assert.equal(existsSync(out), false);
  assert.deepEqual(readdirSync(dir).sort(), ["all-bad.csv"]);
});

test("a JSON catalogue is accepted too, and structural errors are named", () => {
  const dir = tempDir();
  const catalogue = join(dir, "catalogue.json");
  writeFileSync(
    catalogue,
    JSON.stringify({
      items: [
        { name: "Registry Lookup", description: "One NZBN record", price: "0.05" },
        { name: "No Price", description: "refused", price: "" },
      ],
    }),
    "utf8",
  );
  const result = runCli([catalogue, "--out", join(dir, "out")], dir);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /TOTAL 1 listed · 1 refused/);

  const broken = join(dir, "broken.csv");
  writeFileSync(broken, "product,description,price\nA,B,1\n", "utf8");
  const failed = runCli([broken, "--out", join(dir, "out2")], dir);
  assert.equal(failed.status, 1);
  assert.match(failed.stderr, /missing the "name" column/);
});
