/**
 * #1049: the missing-API page is rendered from its JSON, and the check fails when it lags.
 *
 * The page is plain HTML with no build step. The defect this test refuses is the one the row names:
 * a page that still shows yesterday's rows after the JSON moved, with nothing red. The fixture is two
 * rows rendered to a temp file — unchanged passes, one changed field fails naming the row and field,
 * and a runner with no ops volume (the source absent) skips instead of failing.
 *
 * `MISSING_API_JSON` and `MISSING_API_OUT` are the generator's documented env overrides; the real report
 * stays on the ops volume and is never read by these fixtures.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SCRIPT = join(ROOT, "scripts/gen-missing-api-page.mjs");

const PROXY = "domain paid-wrapper demand (NOT a request log)";
const UNIT = "distinct paying agents / 7d, domain-level proxy";

/** Two rows are enough to prove a per-row diff; every field the page renders is present. */
function fixture() {
  return {
    generatedAt: "2026-12-02T18:56:03Z",
    row: "#662",
    question: "Businesses with valuable public data and no self-serve API.",
    demandSource: { perRequestLog: "none found", proxy: { definition: "Distinct agents that paid an x402 seller serving the same domain." } },
    caveats: [
      "`demand.hits` is an alias for `demand.domainPayers7d`; it is a proxy hit, never a request count.",
      "A zero means no wrapper was observed, not that no agent wants the data.",
    ],
    rows: [
      {
        rank: 1,
        host: "www.example.gov",
        name: "Example <Agency>",
        category: "property-tax",
        dataset: "County records & filings",
        landing: "https://www.example.gov/search?x=1&y=2",
        ease: "S",
        demand: {
          proxy: PROXY,
          domainPayers7d: 12,
          upperBoundUsd7d: 99.5,
          hits: 12,
          hitsUnit: UNIT,
        },
      },
      {
        rank: 2,
        host: "data.example.org",
        name: "Data <script>alert(1)</script> Co",
        category: "company-registry",
        dataset: "Entity search",
        landing: "https://data.example.org/",
        ease: "L",
        demand: {
          proxy: PROXY,
          domainPayers7d: 0,
          upperBoundUsd7d: 0,
          hits: 0,
          hitsUnit: UNIT,
        },
      },
    ],
  };
}

function run(args, env) {
  return spawnSync(process.execPath, [SCRIPT, ...args], {
    env: { ...process.env, ...env },
    encoding: "utf8",
  });
}

function withFiles(callback) {
  const dir = mkdtempSync(join(tmpdir(), "missing-api-page-"));
  try {
    const source = join(dir, "missing-api.json");
    const out = join(dir, "missing-api.html");
    writeFileSync(source, `${JSON.stringify(fixture(), null, 2)}\n`);
    return callback({ dir, source, out });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("renders every row from the JSON, with its date, unit, proxy wording and verbatim caveats", () => {
  withFiles(({ source, out }) => {
    const result = run([], { MISSING_API_JSON: source, MISSING_API_OUT: out });
    assert.equal(result.status, 0, `expected exit 0, got ${result.status}: ${result.stderr}`);

    const page = readFileSync(out, "utf8");
    assert.equal((page.match(/<tr data-rank="/g) ?? []).length, 2, "both fixture rows must render");
    assert.match(page, /Report generated <strong>2026-12-02T18:56:03Z<\/strong>/);
    assert.match(page, /Source row <strong>#662<\/strong>/);
    assert.ok(page.includes(PROXY), "the demand.proxy wording must be on the page");
    assert.ok(page.includes(UNIT), "the demand unit must be on the page");
    assert.ok(page.includes("12 <span class=\"muted\">distinct paying agents / 7d, domain-level proxy</span>"));
    assert.ok(page.includes("https://www.example.gov/search?x=1&amp;y=2"), "the landing link must be escaped");

    // Caveats are copied, not paraphrased.
    for (const caveat of fixture().caveats) assert.ok(page.includes(caveat), `caveat missing verbatim: ${caveat}`);

    // Fields from JSON are escaped, so a value cannot become markup.
    assert.ok(page.includes("Example &lt;Agency&gt;"));
    assert.ok(page.includes("County records &amp; filings"));
    assert.ok(!page.includes("<script>alert"), "a JSON value must never become a script tag");
    assert.ok(page.includes("&lt;script&gt;alert(1)&lt;/script&gt;"));

    // The head/nav/main shape the intel402 site checker expects when it is pointed at this page.
    assert.match(page, /<link rel="canonical" href="https:\/\/intel402\.xyz\/missing-api">/);
    assert.match(page, /<main id="main"/);
    assert.match(page, /<a class="brand" href="\/"/);
    for (const target of ["/seller", "/category", "/cost", "/pricing", "/quickstart", "/method", "/status"]) {
      assert.ok(page.includes(`href="${target}"`), `nav is missing ${target}`);
    }
  });
});

test("--check passes on the committed page when the JSON has not moved", () => {
  withFiles(({ source, out }) => {
    assert.equal(run([], { MISSING_API_JSON: source, MISSING_API_OUT: out }).status, 0);
    const result = run(["--check"], { MISSING_API_JSON: source, MISSING_API_OUT: out });
    assert.equal(result.status, 0, `expected exit 0, got ${result.status}: ${result.stderr}`);
    assert.match(result.stdout, /in step — 2 rows/);
  });
});

test("--check exits 1 when one row changed in the JSON, and names the row, field and line", () => {
  withFiles(({ source, out }) => {
    assert.equal(run([], { MISSING_API_JSON: source, MISSING_API_OUT: out }).status, 0);

    const changed = fixture();
    changed.rows[1].demand.hits = 7;
    changed.rows[1].demand.upperBoundUsd7d = 41.25;
    writeFileSync(source, `${JSON.stringify(changed, null, 2)}\n`);

    const result = run(["--check"], { MISSING_API_JSON: source, MISSING_API_OUT: out });
    assert.equal(result.status, 1, `expected exit 1, got ${result.status}: ${result.stderr}`);
    assert.match(result.stderr, /has drifted from the JSON/);
    assert.match(result.stderr, /first differing line: \d+/);
    assert.match(result.stderr, /row: #2 \(data\.example\.org\)/);
    assert.match(result.stderr, /field: demand/);
    assert.match(result.stderr, /json gives: .*7 /);
  });
});

test("--check exits 1 when the page is missing, rather than reporting it in step", () => {
  withFiles(({ source, out }) => {
    const result = run(["--check"], { MISSING_API_JSON: source, MISSING_API_OUT: out });
    assert.equal(result.status, 1, `expected exit 1, got ${result.status}: ${result.stderr}`);
    assert.match(result.stderr, /the page is missing/);
  });
});

test("--check skips with exit 0 when the source JSON is absent (a CI runner has no ops volume)", () => {
  withFiles(({ dir, out }) => {
    const result = run(["--check"], { MISSING_API_JSON: join(dir, "not-mounted.json"), MISSING_API_OUT: out });
    assert.equal(result.status, 0, `expected exit 0, got ${result.status}: ${result.stderr}`);
    assert.match(result.stdout, /skip — no source JSON at/);
    assert.match(result.stdout, /committed page stands/);
  });
});

test("a source that does not have the page's shape is refused, not rendered", () => {
  withFiles(({ source, out }) => {
    const broken = fixture();
    delete broken.rows[0].demand;
    writeFileSync(source, `${JSON.stringify(broken, null, 2)}\n`);

    const result = run([], { MISSING_API_JSON: source, MISSING_API_OUT: out });
    assert.equal(result.status, 2, `expected exit 2, got ${result.status}: ${result.stderr}`);
    assert.match(result.stderr, /rows\[0\]\.demand is missing/);
  });
});
