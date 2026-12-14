#!/usr/bin/env node
/**
 * Negative tests for `scripts/check-board-site.mjs` (#562).
 *
 * A guard that has only ever passed is an assumption. Each case below takes the real tree, breaks exactly one promised
 * property, and asserts the guard notices. The baseline case also runs, so a broken loader fails here first.
 *
 *   node --test scripts/check-board-site.test.mjs
 */
import assert from "node:assert/strict";
import test from "node:test";

import { evaluate, loadSite } from "./check-board-site.mjs";

const site = loadSite();
const problems = () => evaluate(site);
const fresh = () => loadSite();

test("the real 402board site passes the guard", () => {
  assert.deepEqual(problems(), []);
});

test("a /list page that loses the issue template is caught", () => {
  const broken = fresh();
  const key = "apps/console/src/app/board-site/list/page.tsx";
  assert.ok(broken.files.has(key), "the list page must be part of the loaded tree");
  broken.files.set(
    key,
    broken.files.get(key).replace("https://github.com/base-buzz/paystage/issues/new?template=list-a-project.yml", ""),
  );
  assert.match(evaluate(broken).join("\n"), /issue template/);
});

test("an internal link to a page that does not exist is caught", () => {
  const broken = fresh();
  const key = "apps/console/src/app/board-site/about/page.tsx";
  broken.files.set(key, `${broken.files.get(key)}\n<a href="/not-a-page">broken</a>\n`);
  assert.match(evaluate(broken).join("\n"), /dead internal link -> \/not-a-page/);
});

test("a missing favicon file is caught", () => {
  const broken = fresh();
  broken.brand.set("favicon.svg", null);
  assert.match(evaluate(broken).join("\n"), /favicon\.svg is missing/);
});

test("a page removed from the inventory is caught even if its file exists", () => {
  const broken = fresh();
  broken.inventory.pages = broken.inventory.pages.filter((page) => page.path !== "/terms");
  assert.match(evaluate(broken).join("\n"), /required page \/terms is not in board-site\.json/);
});

test("a meta description whose window diverges from the page's ranking window is caught", () => {
  const broken = fresh();
  const home = broken.inventory.pages.find((page) => page.path === "/");
  assert.ok(home, "the inventory must keep its home page");
  home.description = home.description.replace(/7-day/, "last 24 hours");
  assert.match(evaluate(broken).join("\n"), /meta description states a 1-day window but the page ranks a 7-day window/);
});

test("a meta description that states no window is caught", () => {
  const broken = fresh();
  const home = broken.inventory.pages.find((page) => page.path === "/");
  home.description = "x402 host listings ranked by USDC transfers, with coverage on the page. Settlements, not HTTP calls.";
  assert.match(evaluate(broken).join("\n"), /states no window; the page ranks a 7-day window/);
});

test("a header that drops the one quotable figure is caught", () => {
  const broken = fresh();
  const key = "apps/console/src/app/board-site/page.tsx";
  broken.files.set(key, broken.files.get(key).replace("<HeadlineFigure market={market} />", ""));
  assert.match(evaluate(broken).join("\n"), /header does not render HeadlineFigure/);
});
