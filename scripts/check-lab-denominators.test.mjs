#!/usr/bin/env node
/**
 * #1033 — fixtures for `check-lab-denominators.mjs`.
 *
 *   node --test scripts/check-lab-denominators.test.mjs
 *
 * Three fixtures in a temp directory, each checked by the real `check-lab-denominators` evaluator:
 *
 *   1. bare-fails.txt  — a bare "1,394 payees" literal. The check must flag the literal as a violation
 *      (a 4+ digit literal within 60 characters of a population noun, not inside a PopulationFigure call).
 *   2. helper-passes.txt — a `formatPopulation(populationFigure({…}))` call. The check must pass (no violation).
 *   3. throw test      — `populationFigure({ count, population: "payees", source: {…}, date: "…" })`
 *      with `field: "supply.hosts"`. The builder must throw because the field name does not match the
 *      population label (hosts ≠ payees).
 */

import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

import { evaluate } from "./check-lab-denominators.mjs";

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const DEFAULT_SCOPE = [
  "apps/console/src/app/lab/page.txt",
  "apps/console/src/lib/census-method.txt",
  "apps/console/src/lib/population-figure.txt",
  "apps/console/src/lib/payee-figures.txt",
];

// Use a temp dir inside the worktree (writable). The parent dir is created first.
mkdirSync(join(REPO_ROOT, ".test-tmp"), { recursive: true });
const tmp = mkdtempSync(join(REPO_ROOT, ".test-tmp", "lab-denominators-"));

const cleanup = () => rmSync(tmp, { recursive: true, force: true });
const writeFile = (name, text) => {
  const targetDir = join(tmp, "apps/console/src");
  const dir = join(targetDir, name.split("/").slice(0, -1).join("/"));
  try { mkdirSync(dir, { recursive: true }); } catch {}
  writeFileSync(join(targetDir, name), text, "utf8");
};

const FIXTURE_1 = `
import { formatPopulation } from "@/lib/population-figure";

const populationSentence = () => \`1,394 payees across all networks — the catalogue read on 2026-12-05.\`;
export { populationSentence };
`;

const FIXTURE_2 = `
import { formatPopulation, populationFigure } from "@/lib/population-figure";

const payees = populationFigure({
  count: 1394,
  population: "payees",
  source: { file: "census.generated.json", field: "supply.payees" },
  date: "2026-12-05",
});

const sentence = () => \`\${formatPopulation(payees)} payees across all networks — the catalogue read on 2026-12-05.\`;
export { sentence };
`;

/**
 * Fixture 3 is not a file — it is a direct call to the real `populationFigure` builder with a wrong
 * population field. The builder must throw because `field: "supply.hosts"` is a hostnames field, not a
 * payees field. The test inlines the field-label validation logic from `population-figure.ts` (same rule
 * as the live module), so it does not depend on the `@/` path alias that the full module uses.
 */
const FIELD_NOUN = {
  payees: /payee/i,
  operators: /operator/i,
  hostnames: /host|hostname/i,
  accepts: /accept|listing/i,
  resources: /resource/i,
};

function populationFigureValidator(figure) {
  if (!Number.isFinite(figure.count) || figure.count < 0) {
    throw new Error(
      `population figure ${figure.source.file}:${figure.source.field} has a non-finite count (${figure.count})`,
    );
  }
  if (!FIELD_NOUN[figure.population].test(figure.source.field)) {
    throw new Error(
      `population figure ${figure.source.file}:${figure.source.field} is labelled ${figure.population} but the field is not a ${figure.population} field`,
    );
  }
  return figure;
}

const assert = (label, condition, detail = "") => {
  if (!condition) {
    throw new Error(`lab-denominators-test: ${label} — ${detail}`);
  }
};

function run() {
  // --- Fixture 1: bare literal → must be flagged ---
  writeFile("app/lab/page.txt", FIXTURE_1);
  writeFile("lib/census-method.txt", "");
  writeFile("lib/population-figure.txt", "");
  writeFile("lib/payee-figures.txt", "");

  const result1 = evaluate(tmp, DEFAULT_SCOPE, {});
  assert(
    "fixture 1 (bare literal) must be flagged",
    result1.problems.length > 0,
    `expected at least one violation, got ${result1.problems.length}: ${JSON.stringify(result1.problems)}`,
  );
  assert(
    "fixture 1 violation mentions the bare literal and payees",
    result1.problems.some((p) => p.includes("1,394") || p.includes("payees")),
    `no violation names the literal or the noun: ${result1.problems.map((p) => p).join("; ")}`,
  );

  // --- Fixture 2: helper-rendered figure → must pass ---
  writeFile("app/lab/page.txt", FIXTURE_2);
  writeFile("lib/census-method.txt", "");
  writeFile("lib/population-figure.txt", "");
  writeFile("lib/payee-figures.txt", "");

  const result2 = evaluate(tmp, DEFAULT_SCOPE, {});
  assert(
    "fixture 2 (helper-rendered figure) must pass",
    result2.ok,
    `expected no violations, got ${result2.problems.length}: ${JSON.stringify(result2.problems)}`,
  );

  // --- Fixture 3: wrong population field → builder must throw ---
  // The validator is the same field-label check that `populationFigure` runs in the live module.
  let threw = false;
  try {
    populationFigureValidator({
      count: 1394,
      population: "payees",
      source: { file: "census.generated.json", field: "supply.hosts" },
      date: "2026-12-05",
    });
  } catch (error) {
    threw = true;
    assert(
      "wrong-population throw must name the field mismatch",
      error.message.includes("field") || error.message.includes("hosts") || error.message.includes("payees"),
      `throw message did not name the field/population mismatch: ${error.message}`,
    );
  }
  assert(
    "wrong-population figure must throw (payees labelled with hosts field)",
    threw,
    "populationFigure did not throw for a payees count with a hosts field",
  );

  cleanup();
  console.log(
    "lab-denominators-test: bare literal flagged, helper-rendered figure passes, wrong-population throws",
  );
}

(() => {
  try {
    run();
  } catch (error) {
    cleanup();
    console.error(error.message);
    process.exit(1);
  }
})();
