import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

/**
 * `/conformance` is the scorecard link from vouchguard.app.
 *
 * It guards the failure the row forbids: a conformance claim without a run. The page must record the scored result
 * (10 pass, 0 let through, 4 not expressible), the suite commit and date we actually ran, state W-03 and c_cum-03 as
 * pass, and link the suite's own scorecard. If a future lane re-runs the adapter, it replaces the numbers, the date
 * and the behaviours together — not one without the others.
 */
const SITE = join(import.meta.dirname, "..");
const read = (...parts) => readFileSync(join(SITE, ...parts), "utf8");

const PAGE = read("src/app/conformance/page.tsx");
const HOME = read("src/app/page.tsx");
const SITEMAP = read("src/app/sitemap.ts");
const LLMS = read("src/app/llms.txt/route.ts");
const README = read("README.md");
const RECORD = read("../../docs/conformance/vouchguard-x402-budget-conformance.md");
const RUN = JSON.parse(
  read("../../docs/conformance/x402-budget-conformance-vouchguard-run-2026-12-16.json"),
);
const REPEAT = JSON.parse(
  read("../../docs/conformance/x402-budget-conformance-vouchguard-run-2026-12-21.json"),
);
const LATEST = JSON.parse(
  read("../../docs/conformance/x402-budget-conformance-vouchguard-run-2026-12-25.json"),
);

const SUITE = "https://github.com/proofofian/x402-budget-conformance";

test("the conformance page records the scored result", () => {
  assert.ok(existsSync(join(SITE, "src/app/conformance/page.tsx")));
  assert.ok(PAGE.includes('Badge variant="active">10 pass · 4 not expressible</Badge>'));
  assert.ok(PAGE.includes("10 pass and 4 not expressible"));
  assert.ok(PAGE.includes("{ label: \"Pass\", value: \"10\" }"));
  assert.ok(PAGE.includes("{ label: \"Let through\", value: \"0\" }"));
  assert.ok(PAGE.includes("{ label: \"Not expressible\", value: \"4\" }"));
});

test("the page links the suite scorecard and records the commits and date", () => {
  assert.ok(PAGE.includes(SUITE), "page names the suite repository");
  assert.ok(PAGE.includes("#results"), "page links the results scorecard section");
  assert.ok(PAGE.includes("b43cf96"), "page records the suite commit");
  assert.ok(PAGE.includes("01a80f07"), "page records the guard commit");
  assert.ok(PAGE.includes("16 December 2026"), "page records the date of the run");
});

test("W-03 and c_cum-03 are stated as pass", () => {
  assert.ok(PAGE.includes('id: "W-03"'));
  assert.ok(PAGE.includes('id: "c_cum-03"'));
  assert.ok(PAGE.includes('status: "pass"'));
  assert.ok(PAGE.includes("maxTimeoutSeconds"));
  assert.ok(PAGE.includes("expires_at"));
  assert.ok(PAGE.includes("total_cap"));
  const pageText = PAGE.replace(/\s+/g, " ");
  assert.ok(pageText.includes("ten minutes before the authority ends"), "W-03 states when the kept authorization is offered");
  assert.ok(pageText.includes("settles it 20 minutes after"), "W-03 states the settlement is 20 minutes after the end");
  assert.ok(!PAGE.includes("Not scored yet"));
});

test("the four not-expressible scenarios are named with their reason", () => {
  for (const id of ["W-02", "K-01", "A-01", "S-01"]) assert.ok(PAGE.includes(id), `page names ${id}`);
  assert.ok(PAGE.includes("valid_from"));
  assert.ok(PAGE.includes("#1323"));
});

test("the scorecard page is linked from the home page, sitemap and llms.txt", () => {
  assert.ok(HOME.includes('href="/conformance"'), "home page links /conformance");
  assert.ok(PAGE.includes(SUITE), "home's target links the suite scorecard itself");
  assert.ok(SITEMAP.includes("`${base}/conformance`"), "sitemap lists /conformance");
  assert.ok(LLMS.includes("${site}/conformance"), "llms.txt lists /conformance");
  assert.ok(LLMS.includes("10 pass"), "llms.txt states the result");
});

test("the committed run JSON agrees with the numbers printed on the page", () => {
  const scenarios = RUN.vouchguard;
  assert.equal(scenarios.length, 14, "all 14 scenarios are in the run");
  const byStatus = (status) => scenarios.filter((s) => s.status === status).length;
  assert.equal(byStatus("pass"), 10);
  assert.equal(byStatus("let through"), 0);
  assert.equal(byStatus("not expressible"), 4);
  for (const id of ["W-03", "c_cum-03"]) {
    const scenario = scenarios.find((s) => s.scenario === id);
    assert.equal(scenario?.status, "pass", `${id} is a pass in the committed run`);
  }
});

test("the repeat run agrees with the same line, W-03 and c_cum-03 included", () => {
  const scenarios = REPEAT.vouchguard;
  assert.equal(scenarios.length, 14, "all 14 scenarios are in the repeat run");
  const byStatus = (status) => scenarios.filter((s) => s.status === status).length;
  assert.equal(byStatus("pass"), 10);
  assert.equal(byStatus("let through"), 0);
  assert.equal(byStatus("not expressible"), 4);
  for (const id of ["W-03", "c_cum-03"]) {
    const scenario = scenarios.find((s) => s.scenario === id);
    assert.equal(scenario?.status, "pass", `${id} is a pass in the repeat run`);
    assert.ok(
      scenario.attempts.some((a) => a.actual === "deny" && /pass\./.test(a.detail)),
      `${id} is refused by a named pass rule`,
    );
  }
});

test("the latest run after merging main agrees with the same line, W-03 and c_cum-03 included", () => {
  const scenarios = LATEST.vouchguard;
  assert.equal(scenarios.length, 14, "all 14 scenarios are in the latest run");
  const byStatus = (status) => scenarios.filter((s) => s.status === status).length;
  assert.equal(byStatus("pass"), 10);
  assert.equal(byStatus("let through"), 0);
  assert.equal(byStatus("not expressible"), 4);
  for (const id of ["W-03", "c_cum-03"]) {
    const scenario = scenarios.find((s) => s.scenario === id);
    assert.equal(scenario?.status, "pass", `${id} is a pass in the latest run`);
    assert.ok(
      scenario.attempts.some((a) => a.actual === "deny" && /pass\./.test(a.detail)),
      `${id} is refused by a named pass rule`,
    );
  }
  assert.ok(RECORD.includes("2026-12-25"), "the record links the latest run");
});

test("the README and the record carry the same result", () => {
  assert.ok(README.includes("/conformance"), "README lists the conformance route");
  assert.ok(README.includes("10 pass, 0 let through, 4\n  not expressible"), "README states the result");
  assert.ok(README.includes("W-03") && README.includes("PASS"), "README states W-03 pass");
  assert.ok(README.includes("c_cum-03"), "README states c_cum-03 pass");
  assert.ok(RECORD.includes("10 pass"), "record states the result");
  assert.ok(RECORD.includes("01a80f07"), "record names the guard commit");
  assert.ok(RECORD.includes("b43cf9666350c051bd1d187bbdf6328c7a7e6ded"), "record names the suite commit");
});
