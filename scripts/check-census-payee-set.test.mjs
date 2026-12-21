/**
 * #1626 — the census payTo agreement guard: a census host whose payTo is missing from the payee
 * set must fail, naming the host and address, and the committed snapshots must agree.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { evaluateCensusPayeeSet, parseCheckArgs, runCheck } from "./check-census-payee-set.mjs";

const SCRIPT = fileURLToPath(new URL("./check-census-payee-set.mjs", import.meta.url));
const ROOT = fileURLToPath(new URL("..", import.meta.url));
const A = "0x209693bc6afc0c5328ba36faf03c514ef312287c";
const B = "0x000000000000000000000000000000000000dead";
const SOL = "9MkM5Ra48KFcSv9HDQ8sb3C3r5HjouEwGQ6sp1cx1vde";
const NANO = "nano_19zs7s5cwnccx7nqyhukxhuxnjqk14xzicbhue1o9kn6n3bescfc8rbpwmdg";
const ZERO = `0x${"0".repeat(40)}`;

const census = (rows) => ({ schema: "paystage-census-payto/v1", rows });
const payeeSet = (payees, counts = undefined) => ({
  payees,
  ...(counts ? { counts } : {}),
});

test("the committed census payTo snapshot agrees with the 3,046-payee set and records the additions and 441 merged hosts", () => {
  const result = runCheck(parseCheckArgs([]), ROOT);
  assert.equal(result.ok, true, result.problems.join("\n"));
  assert.equal(result.checked.hosts_checked, 1118);
  assert.equal(result.checked.distinct_census_addresses, 733);
  assert.equal(result.checked.payees_total, 3046);
  assert.equal(result.checked.payees_evm, 2893);
  assert.equal(result.checked.payees_non_evm, 153);
  assert.deepEqual(result.checked.additions, { total: 427, evm: 381, non_evm: 46 });
  assert.deepEqual(result.checked.uncovered, { total: 441, dated: 441 });
});

test("a census host whose payTo is not in the payee set fails and names the host and address", () => {
  const result = evaluateCensusPayeeSet({
    census: census([{ host: "a.example", payTo: A }, { host: "b.example", payTo: B }]),
    payeeSet: payeeSet([A]),
  });
  assert.equal(result.ok, false);
  assert.ok(result.problems.some((p) => p.includes("b.example") && p.includes(B)));
});

test("conflicting census payTo values for one host fail", () => {
  const result = evaluateCensusPayeeSet({
    census: census([
      { host: "a.example", payTo: A },
      { host: "A.EXAMPLE", payTo: B },
    ]),
    payeeSet: payeeSet([A, B]),
  });
  assert.equal(result.ok, false);
  assert.ok(result.problems.some((p) => p.includes("conflicting payTo values")));
});

test("invalid or zero census payTo values fail", () => {
  const invalid = evaluateCensusPayeeSet({
    census: census([{ host: "a.example", payTo: "not-an-address" }]),
    payeeSet: payeeSet([A]),
  });
  assert.equal(invalid.ok, false);
  assert.ok(invalid.problems.some((p) => p.includes("invalid payTo")));
  const zero = evaluateCensusPayeeSet({
    census: census([{ host: "a.example", payTo: ZERO }]),
    payeeSet: payeeSet([A]),
  });
  assert.equal(zero.ok, false);
  assert.ok(zero.problems.some((p) => p.includes("zero payTo")));
});

test("Nano payees count as valid non-EVM addresses", () => {
  const result = evaluateCensusPayeeSet({
    census: census([{ host: "nano.example", payTo: NANO }]),
    payeeSet: payeeSet([NANO], { total: 1, evm: 0 }),
  });
  assert.equal(result.ok, true, result.problems.join("\n"));
  assert.equal(result.checked.payees_non_evm, 1);
});

test("an additions list entry missing from the set and an uncovered host without a probe date fail", () => {
  const result = evaluateCensusPayeeSet({
    census: census([{ host: "a.example", payTo: A }]),
    payeeSet: payeeSet([A]),
    additions: { counts: { distinct_additions: 1, evm: 1 }, additions: [{ address: B, kind: "evm" }] },
    uncovered: { counts: { in_neither: 1 }, hosts: [{ host: "m.example", payTo: A, payee_probe_date: null }] },
  });
  assert.equal(result.ok, false);
  assert.ok(result.problems.some((p) => p.includes(`addition ${B}`)));
  assert.ok(result.problems.some((p) => p.includes("m.example") && p.includes("payee_probe_date")));
});

test("stale payee-set count metadata fails", () => {
  const result = evaluateCensusPayeeSet({
    census: census([{ host: "a.example", payTo: A }]),
    payeeSet: payeeSet([A], { total: 2, evm: 1 }),
  });
  assert.equal(result.ok, false);
  assert.ok(result.problems.some((p) => p.includes("counts.total=2")));
});

test("CLI exits 1 on a disagreeing fixture and 0 on the committed files", () => {
  const dir = mkdtempSync(join(tmpdir(), "census-payee-check-"));
  mkdirSync(join(dir, "docs/state"), { recursive: true });
  writeFileSync(join(dir, "docs/state/census-payto-2026-12-18.json"), JSON.stringify(census([{ host: "a.example", payTo: A }])));
  writeFileSync(join(dir, "docs/state/payee-collection.json"), JSON.stringify(payeeSet([B])));
  const bad = spawnSync(
    process.execPath,
    [SCRIPT, "--census", join(dir, "docs/state/census-payto-2026-12-18.json"), "--payees", join(dir, "docs/state/payee-collection.json")],
    { encoding: "utf8" },
  );
  assert.equal(bad.status, 1, bad.stderr);
  assert.match(bad.stderr, /a\.example/);
  const good = spawnSync(process.execPath, [SCRIPT], { encoding: "utf8" });
  assert.equal(good.status, 0, good.stderr);
  assert.match(good.stdout, /check-census-payee-set: ok/);
});

test("CLI exits 1 with --json when a fixture disagrees, and omits optional files when passed empty defaults", () => {
  const dir = mkdtempSync(join(tmpdir(), "census-payee-check-"));
  const censusPath = join(dir, "census.json");
  const payeesPath = join(dir, "payees.json");
  writeFileSync(censusPath, JSON.stringify(census([{ host: "a.example", payTo: A }])));
  writeFileSync(payeesPath, JSON.stringify(payeeSet([B])));
  const r = spawnSync(
    process.execPath,
    [SCRIPT, "--json", "--census", censusPath, "--payees", payeesPath, "--additions", "", "--uncovered", ""],
    { encoding: "utf8" },
  );
  // Empty paths are treated as absent by the runner (falsy), so no optional file is opened.
  assert.equal(r.status, 1, r.stderr);
  const body = JSON.parse(r.stdout);
  assert.equal(body.ok, false);
  assert.ok(body.problems.some((p) => p.includes("a.example") && p.includes(A)));
});

test("committed snapshot files parse and the passing check reads all four artifacts", () => {
  const options = parseCheckArgs([]);
  for (const key of ["census", "payees", "additions", "uncovered"]) {
    const doc = JSON.parse(readFileSync(join(ROOT, options[key]), "utf8"));
    assert.ok(doc && typeof doc === "object");
  }
});
