import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

/**
 * `/conformance` is the scorecard link from vouchguard.app.
 *
 * It is also a guard against the failure the row forbids: a conformance claim without a run. The page must say
 * plainly that VouchGuard is not on the x402-budget-conformance scorecard, name the suite commit and date we actually
 * checked, state W-03 and c_cum-03 as not expressible, and link the suite's own scorecard. If a future lane runs a
 * real adapter, it replaces "Not scored yet" and the reasons together — not one without the others.
 */
const SITE = join(import.meta.dirname, "..");
const read = (...parts) => readFileSync(join(SITE, ...parts), "utf8");

const PAGE = read("src/app/conformance/page.tsx");
const HOME = read("src/app/page.tsx");
const SITEMAP = read("src/app/sitemap.ts");
const LLMS = read("src/app/llms.txt/route.ts");
const README = read("README.md");

const SUITE = "https://github.com/proofofian/x402-budget-conformance";

test("the conformance page exists and is not scored today", () => {
  assert.ok(existsSync(join(SITE, "src/app/conformance/page.tsx")));
  assert.ok(PAGE.includes('<Badge variant="unknown">Not scored yet</Badge>'));
  assert.ok(PAGE.includes("not on the x402-budget-conformance scorecard"));
  assert.ok(PAGE.includes("no line to show"));
});

test("the page links the suite scorecard and records the commit and date checked", () => {
  assert.ok(PAGE.includes(SUITE), "page names the suite repository");
  assert.ok(PAGE.includes("#results"), "page links the results scorecard section");
  assert.ok(PAGE.includes("b43cf96"), "page records the suite commit checked");
  assert.ok(PAGE.includes("15 December 2026"), "page records the date of the run");
});

test("W-03 and c_cum-03 are stated as not expressible", () => {
  assert.ok(PAGE.includes('id: "W-03"'));
  assert.ok(PAGE.includes('id: "c_cum-03"'));
  assert.ok(PAGE.includes("not expressible"));
  assert.ok(PAGE.includes("maxTimeoutSeconds"));
  assert.ok(PAGE.includes("expires_at"));
});

test("the scorecard page is linked from the home page, sitemap and llms.txt", () => {
  assert.ok(HOME.includes('href="/conformance"'), "home page links /conformance");
  assert.ok(PAGE.includes(SUITE), "home's target links the suite scorecard itself");
  assert.ok(SITEMAP.includes("`${base}/conformance`"), "sitemap lists /conformance");
  assert.ok(LLMS.includes("${site}/conformance"), "llms.txt lists /conformance");
});

test("the README records why the pass cannot be scored and lists the route", () => {
  assert.ok(README.includes("/conformance"), "README lists the conformance route");
  assert.ok(README.includes("not a\npayer") || README.includes("not a payer"), "README says a pass is not a payer");
  assert.ok(README.includes("W-03") && README.includes("not expressible"), "README states W-03");
  assert.ok(README.includes("c_cum-03"), "README states c_cum-03");
});
