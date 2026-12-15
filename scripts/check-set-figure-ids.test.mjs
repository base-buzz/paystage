#!/usr/bin/env node
/**
 * #1208 fixtures: the shared set-id namespace guard.
 *
 * Runs the executable rather than a copy of its logic — the exit code and the refusal sentence are
 * the contract. The row names two fixtures explicitly: two definitions of one id fails, and a
 * single definition passes.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { auditSetFigureIds } from "./lib/set-figure-ids.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const CHECK = join(ROOT, "scripts/check-set-figure-ids.mjs");
const FIXTURES = join(ROOT, "scripts/fixtures/set-figure-ids");

function run(args) {
  try {
    const out = execFileSync(process.execPath, [CHECK, ...args], { cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
    return { code: 0, out };
  } catch (error) {
    return { code: error.status ?? 1, out: `${error.stdout ?? ""}${error.stderr ?? ""}` };
  }
}

const fixture = (name) => run(["--fixture", join(FIXTURES, name)]);

test("a single definition passes (exit 0)", () => {
  const result = fixture("single");
  assert.equal(result.code, 0, result.out);
});

test("two definitions of one id across files fails (exit 10)", () => {
  const result = fixture("two-definitions");
  assert.equal(result.code, 10, result.out);
  assert.match(result.out, /figure\.market\.payees\.count carries two definitions across files/);
});

test("a findings set id absent from the register fails once the register exists (exit 10)", () => {
  const result = fixture("absent");
  assert.equal(result.code, 10, result.out);
  assert.match(result.out, /figure\.market\.unknown\.count.*absent from the figure register/);
});

test("a findings tuple that differs from the register entry fails (exit 10)", () => {
  const result = fixture("mismatch");
  assert.equal(result.code, 10, result.out);
  assert.match(result.out, /figure\.market\.payees\.count carries two definitions across files/);
  assert.match(result.out, /the figure register says/);
});

test("a set entry missing population/unit/window fails (exit 10)", () => {
  const result = fixture("missing-field");
  assert.equal(result.code, 10, result.out);
  assert.match(result.out, /has no unit/);
});

test("a set entry without a figure.<id> id fails (exit 10)", () => {
  const result = fixture("legacy-set");
  assert.equal(result.code, 10, result.out);
  assert.match(result.out, /declares no `figure\.<id>` id/);
});

test("the register itself cannot carry two definitions under one id (exit 10)", () => {
  const result = fixture("register-duplicate");
  assert.equal(result.code, 10, result.out);
  assert.match(result.out, /figure\.market\.payees\.count carries two definitions in the figure register/);
});

test("without a register the id convention still validates, and the cross-check is skipped (exit 0)", () => {
  const result = fixture("no-register");
  assert.equal(result.code, 0, result.out);
  assert.match(result.out, /figure register absent/);
});

test("the register may key the entry by figure.<id> or by <id>; both name the same id", () => {
  const body = [
    "## Sets",
    "",
    "set: 2,375 payees — apps/console/src/lib/market-payees.generated.json · figure.market.payees.count · population: distinct payees with volume · unit: count · window: 7 days · source: apps/console/src/lib/market-payees.generated.json",
  ].join("\n");
  for (const registerId of ["market.payees.count", "figure.market.payees.count"]) {
    const result = auditSetFigureIds({
      findings: [{ path: "findings/r200.md", body }],
      register: {
        figures: [{
          id: registerId,
          population: "distinct payees with volume",
          unit: "count",
          window: "7 days",
          source: "apps/console/src/lib/market-payees.generated.json",
        }],
      },
    });
    assert.deepEqual(result.problems, [], `${registerId}: ${result.problems.join("\n")}`);
  }
});

test("the real tree passes with no register yet, and does not require a ## Sets block from legacy files", () => {
  const result = run([]);
  assert.equal(result.code, 0, result.out);
});
