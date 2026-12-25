/**
 * #1067: the missing-API page is generated from its JSON, and its probe claim is per row.
 *
 * The fixture covers the four probe shapes: four recorded paths, one recorded path
 * (`detection.openapi` only), a gate-only row, and a row with no probe record. It also proves the
 * drift failure (one changed row -> exit 1 naming the row and field), the missing-page failure,
 * the absent-source skip (CI has no ops volume), and the malformed-source exit 2.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const GEN = join(ROOT, "scripts/gen-missing-api-page.mjs");

const TEMP_BASE = (() => {
  try {
    const probe = mkdtempSync(join(tmpdir(), "missing-api-probe-"));
    rmSync(probe, { recursive: true, force: true });
    return tmpdir();
  } catch {
    return "/tmp";
  }
})();

const FOUR = "/api, /api/v1, /openapi.json, /swagger.json — no JSON response";
const row = (rank, overrides = {}) => ({
  rank,
  host: `data${rank}.example.gov`,
  name: `Agency ${rank}`,
  category: "property-tax",
  dataset: "County records",
  landing: `https://data${rank}.example.gov/`,
  ease: "M",
  demand: { proxy: "domain paid-wrapper demand (NOT a request log)", domainPayers7d: 12, upperBoundUsd7d: 99.5, hits: 12, hitsUnit: "distinct paying agents / 7d, domain-level proxy", hitsAreProxy: true },
  detection: { httpStatus: 200, observedAt: "2026-12-02T11:10:16.224Z", apiProbe: FOUR },
  why: "A public record with no self-serve API.",
  ...overrides,
});
const fixture = () => ({
  generatedAt: "2026-12-02T18:56:03Z",
  row: "#662",
  question: "Businesses with valuable public data and no self-serve API.",
  demandSource: { perRequestLog: "none found", proxy: { name: "domain paid-wrapper demand (NOT a request log)", definition: "Distinct agents that paid an x402 seller serving the same domain.", window: "7 days ending 2026-12-01", limits: ["A zero means no wrapper was observed, not that no agent wants the data."] } },
  method: { candidateSources: ["docs/state/alpha-sources.jsonl (153 probed URLs, 2026-12-02)"], detection: "A candidate is kept only if a probe recorded HTTP 200 with no JSON response or a 401/403 gate.", ranking: "domainPayers7d desc, then ease, then host." },
  caveats: ["Absence of /openapi.json is not proof that no API exists; it is proof that none was found at the paths that row's own detection records."],
  rows: [
    row(1),
    row(2, { detection: { httpStatus: 200, observedAt: "2026-12-02", openapi: "404" } }),
    row(3, { detection: { httpStatus: 403, observedAt: "2026-12-02", apiProbe: "not probed (gate)", gate: "HTTP 403 to a polite UA; page not read" } }),
    row(4, { detection: { httpStatus: 200, observedAt: "2026-12-02" } }),
  ],
});
const run = (args, env = {}) =>
  spawnSync(process.execPath, [GEN, ...args], { env: { ...process.env, ...env }, encoding: "utf8" });
function withFiles(callback) {
  const dir = mkdtempSync(join(TEMP_BASE, "missing-api-paystage-"));
  try {
    const source = join(dir, "missing-api.json");
    const out = join(dir, "missing-api.html");
    writeFileSync(source, `${JSON.stringify(fixture(), null, 2)}\n`);
    return callback({ dir, source, out });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("renders the paths each row actually probed, not a blanket four", () => {
  withFiles(({ source, out }) => {
    const result = run(["--write", "--source", source, "--out", out]);
    assert.equal(result.status, 0, `expected exit 0, got ${result.status}: ${result.stderr}`);
    const page = readFileSync(out, "utf8");
    assert.match(page, /<td data-label="Paths probed"><code>\/api<\/code> <code>\/api\/v1<\/code> <code>\/openapi.json<\/code> <code>\/swagger.json<\/code><\/td>/);
    assert.match(page, /data-answer="not found at \/openapi\.json on 2026-12-02"/);
    assert.match(page, /<td data-label="Paths probed"><code>\/openapi\.json<\/code><\/td>/);
    assert.match(page, /data-answer="not found at \/openapi\.json on 2026-12-02"/);
    assert.match(page, /<td data-label="Paths probed"><span class="muted">not probed \(gate\)<\/span><\/td>/);
    assert.match(page, /<td data-label="Paths probed"><span class="muted">not recorded<\/span><\/td>/);
    assert.ok(!/four\s+(?:probed\s+)?paths/i.test(page), "the page must not assert four probed paths");
  });
});

test("--check is green on a matching page and exits 1 on a drifted one, naming the row", () => {
  withFiles(({ source, out }) => {
    assert.equal(run(["--write", "--source", source, "--out", out]).status, 0);
    const okay = run(["--check", "--source", source, "--out", out]);
    assert.equal(okay.status, 0, `expected exit 0, got ${okay.status}: ${okay.stderr}`);
    assert.match(okay.stdout, /in step — 4 rows/);
    const changed = fixture();
    changed.rows[0].demand.hits = 7;
    writeFileSync(source, `${JSON.stringify(changed, null, 2)}\n`);
    const drift = run(["--check", "--source", source, "--out", out]);
    assert.equal(drift.status, 1, `expected exit 1, got ${drift.status}: ${drift.stderr}`);
    assert.match(drift.stderr, /first differing line: \d+/);
    assert.match(drift.stderr, /row: #1 \(data1\.example\.gov\)/);
    assert.match(drift.stderr, /field: data-demand/);
  });
});

test("--check exits 0 (skipped) when no source is mounted, and 1 when the page is missing", () => {
  withFiles(({ dir, source, out }) => {
    const skipped = run(["--check", "--source", join(dir, "absent.json"), "--out", out]);
    assert.equal(skipped.status, 0, `expected skip exit 0, got ${skipped.status}: ${skipped.stderr}`);
    assert.match(skipped.stdout, /skipped — no source JSON/);
    const missing = run(["--check", "--source", source, "--out", out]);
    assert.equal(missing.status, 1, `expected exit 1, got ${missing.status}: ${missing.stderr}`);
    assert.match(missing.stderr, /the page is missing/);
  });
});

test("--check exits 2 when the JSON is malformed and 2 when --write has no source", () => {
  withFiles(({ dir, out }) => {
    const broken = join(dir, "broken.json");
    writeFileSync(broken, "{not json");
    assert.equal(run(["--check", "--source", broken, "--out", out]).status, 2);
    assert.equal(run(["--write", "--source", join(dir, "absent.json"), "--out", out]).status, 2);
  });
});

test("--json returns a parseable result for check and write", () => {
  withFiles(({ source, out }) => {
    const write = run(["--write", "--json", "--source", source, "--out", out]);
    assert.equal(write.status, 0);
    assert.equal(JSON.parse(write.stdout).ok, true);
    const check = run(["--check", "--json", "--source", source, "--out", out]);
    assert.equal(check.status, 0);
    assert.equal(JSON.parse(check.stdout).mode, "check");
  });
});
