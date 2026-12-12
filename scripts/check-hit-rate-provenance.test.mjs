/**
 * #948 — the drift check compares ids and values, not serialised bytes.
 *
 * The property is directional, so both directions are fixtures here:
 *
 *   - a **formatting-only** artefact (different indentation, reversed key order, reversed row order) passes the real
 *     check, because the byte shape is not the claim;
 *   - a **dropped id** fails and names the id, because "wi-median vanished" is actionable and "bytes differ" is not.
 *
 * The third test is the anti-weakening half: the id set alone cannot see a changed figure under the same id, so a
 * value edit must still be red. The check and the generator both call `artefactDriftProblems`.
 *
 *   node --test scripts/check-hit-rate-provenance.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { spawnSync } from "node:child_process";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { artefactDriftProblems, deriveProvenance } from "./lib/hit-rate-provenance.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const readJson = (relative) => JSON.parse(readFileSync(join(ROOT, relative), "utf8"));

const source = readJson("scripts/fixtures/hit-rate-provenance.source.json");
const oklahoma = readJson("apps/console/src/lib/unclaimed-hit-rate.generated.json");
const committed = readJson("apps/console/src/lib/hit-rate-provenance.generated.json");
const derived = deriveProvenance(source, oklahoma);

/** Reindent, reverse every object key, and reverse id-bearing arrays — all presentation, no value change. */
function reformat(value) {
  if (Array.isArray(value)) return [...value].reverse().map(reformat);
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(Object.keys(value).reverse().map((key) => [key, reformat(value[key])]));
  }
  return value;
}

const runCheck = (artefact) => {
  const dir = mkdtempSync(join(tmpdir(), "hit-rate-drift-"));
  const file = join(dir, "hit-rate-provenance.generated.json");
  writeFileSync(file, `${JSON.stringify(artefact, null, 4)}\n`);
  try {
    const result = spawnSync(process.execPath, [join(ROOT, "scripts/check-hit-rate-provenance.mjs")], {
      cwd: ROOT,
      encoding: "utf8",
      env: { ...process.env, PAYSTAGE_HIT_RATE_PROVENANCE: file },
    });
    return { ...result, dir };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
};

test("#948 a formatting-only change passes: key order, row order and indentation are not the claim", () => {
  // The shared comparator sees no drift...
  assert.deepEqual(artefactDriftProblems(reformat(committed), derived), []);

  // ...and the real check exits 0 against the reformatted artefact.
  const result = runCheck(reformat(committed));
  assert.equal(result.status, 0, `the reformatted artefact should pass, got exit ${result.status}:\n${result.stderr}`);
  assert.match(result.stdout, /check-hit-rate-provenance: clean/);
});

test("#948 a dropped id fails and the message names the id", () => {
  const dropped = structuredClone(committed);
  dropped.rows = dropped.rows.filter((row) => row.id !== "wi-median");

  const problems = artefactDriftProblems(dropped, derived);
  assert.match(problems.join("\n"), /missing 1 id\(s\) a fresh derivation contains: wi-median/);

  const result = runCheck(dropped);
  assert.equal(result.status, 1, `a dropped id must fail, got exit ${result.status}:\n${result.stdout}`);
  assert.match(result.stderr, /FAIL .*missing 1 id\(s\) a fresh derivation contains: wi-median/);
});

test("#948 the value assertion survives: a changed figure under the same id is still red", () => {
  const edited = structuredClone(committed);
  edited.rows.find((row) => row.id === "wi-median").value += 1;

  const problems = artefactDriftProblems(edited, derived);
  assert.match(problems.join("\n"), /wi-median: the committed row differs from a fresh derivation in value/);

  const result = runCheck(edited);
  assert.equal(result.status, 1, "a changed figure under the same id must still fail");
  assert.match(result.stderr, /wi-median: the committed row differs from a fresh derivation in value/);
});
