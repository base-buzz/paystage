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

import { artefactDriftProblems, deriveProvenance, hitRatePageProblems } from "./lib/hit-rate-provenance.mjs";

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

/**
 * The temp root. `os.tmpdir()` honours TMPDIR, and on a host where /work/tmp is not writable by this user the default
 * mkdtemp fails with EACCES before any assertion runs. Try the environment's root, then the worktree-local `.tmp`, which
 * is tracked and writable here, so the test proves the check rather than the host's permissions.
 */
const tempRoot = () => {
  for (const candidate of [tmpdir(), join(ROOT, ".tmp")]) {
    try {
      const probe = mkdtempSync(join(candidate, "hit-rate-drift-"));
      rmSync(probe, { recursive: true, force: true });
      return candidate;
    } catch {
      /* try the next writable root */
    }
  }
  throw new Error("no writable temp root for the hit-rate drift fixtures");
};

const runCheck = (artefact) => {
  const dir = mkdtempSync(join(tempRoot(), "hit-rate-drift-"));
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

/**
 * #1867 — every page that quotes the hit rate names Wisconsin as its single population.
 *
 * The open-data-portal route gives one state-level file (Texas 2021, non-tabular, row API 403) and no API, and the
 * Socrata federation search returns five datasets, four municipal/demo, so there is no second comparable observation.
 * These fixtures are the negative proof: a quoting page without the sentence is red, and a page that names another
 * state as the population is red even when it also names Wisconsin.
 */
const wisconsinSentence = committed.unverifiedElsewhere.wisconsin;
const oklahomaSentence = committed.unverifiedElsewhere.oklahoma;
const pageContext = {
  wisconsin: wisconsinSentence,
  oklahoma: oklahomaSentence,
  measuredValues: committed.rows.filter((row) => row.kind === "rate").map((row) => row.valueDisplay),
  ownerCounts: committed.rows.filter((row) => row.kind === "count").map((row) => row.valueDisplay),
  moneyValues: committed.rows.filter((row) => row.kind === "money").map((row) => row.valueDisplay),
};

test("#1867 a page quoting the rate without the Wisconsin population is a problem", () => {
  const page = { path: "apps/console/src/app/example/page.tsx", text: `export default function Page() { return <p>hit rate 10.1%</p>; }` };
  const problems = hitRatePageProblems([page], pageContext).join("\n");
  assert.match(problems, /without naming Wisconsin/);
  assert.match(problems, /Texas 2021 file as unmeasured/);
});

const labelledText = `<p>{UNVERIFIED_ELSEWHERE}</p><p>{OPEN_DATA_ROUTE_UNMEASURED}</p>`;

test("#1867 a page with the Wisconsin sentence passes, and a generic hit rate is not the unclaimed one", () => {
  const page = { path: "apps/console/src/app/example/page.tsx", text: `${labelledText}<p>10.1%</p>` };
  assert.deepEqual(hitRatePageProblems([page], pageContext), []);
  const unrelated = { path: "apps/console/src/app/other/page.tsx", text: "<p>a 2% hit rate would be the surprising number</p>" };
  assert.deepEqual(hitRatePageProblems([unrelated], pageContext), []);
});

test("#1867 a quoted rate without the Texas 2021 unmeasured caveat is a problem", () => {
  const page = { path: "apps/console/src/app/example/page.tsx", text: `<p>{UNVERIFIED_ELSEWHERE}</p><p>10.1%</p>` };
  assert.match(hitRatePageProblems([page], pageContext).join("\n"), /Texas 2021 file as unmeasured/);
});

test("#1867 a page that says 'measured in Texas' presents a second population and is red", () => {
  const page = { path: "apps/console/src/app/example/page.tsx", text: `${labelledText}<p>measured in Texas</p><p>10.1%</p>` };
  const problems = hitRatePageProblems([page], pageContext);
  assert.equal(problems.length, 1);
  assert.match(problems[0], /measured in Texas/);
});

test("#1867 the labelled Oklahoma sentence is allowed, the bare state name is not", () => {
  const labelled = { path: "apps/console/src/app/example/page.tsx", text: `${labelledText}<p>{OKLAHOMA_UNVERIFIED_ELSEWHERE}</p><p>10.1%</p>` };
  assert.deepEqual(hitRatePageProblems([labelled], pageContext), []);
  const bare = { path: "apps/console/src/app/example/page.tsx", text: `${labelledText}<p>measured in Oklahoma</p><p>10.1%</p>` };
  assert.match(hitRatePageProblems([bare], pageContext).join("\n"), /measured in Oklahoma/);
});

test("#1867 a page quoting the $271 median or the p90 without the Wisconsin population is a problem", () => {
  for (const figure of ["$270.89", "$1,595.00", "$665,854,089"]) {
    const page = { path: "apps/console/src/app/example/page.tsx", text: `<p>median ${figure}</p>` };
    assert.match(hitRatePageProblems([page], pageContext).join("\n"), /without naming Wisconsin/, figure);
    assert.deepEqual(
      hitRatePageProblems([{ ...page, text: `${labelledText}<p>${figure}</p>` }], pageContext),
      [],
      figure,
    );
  }
});

test("#1867 an open-data route without the 'Texas file is unmeasured' caveat is a problem", () => {
  const implies = {
    path: "apps/console/src/app/example/page.tsx",
    text: `<p>{UNVERIFIED_ELSEWHERE}</p><p>the state open-data portal publishes the rows</p><p>10.1%</p>`,
  };
  const problems = hitRatePageProblems([implies], pageContext).join("\n");
  assert.match(problems, /Texas 2021 file as unmeasured/);
  const qualified = {
    path: "apps/console/src/app/example/page.tsx",
    text: `<p>{UNVERIFIED_ELSEWHERE}</p><p>the open-data portal's Texas 2021 listing is a non-tabular file</p><p>10.1%</p>`,
  };
  assert.deepEqual(hitRatePageProblems([qualified], pageContext), []);
});
