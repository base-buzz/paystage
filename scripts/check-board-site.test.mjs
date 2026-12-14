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

test("a marketplace view that stops saying who takes the money is caught", () => {
  const broken = fresh();
  const key = "apps/console/src/components/board-site/MarketplaceListings.tsx";
  assert.ok(broken.files.has(key), "the marketplace view must be part of the loaded tree");
  broken.files.set(key, broken.files.get(key).replace(/Who takes the money/g, "Recipient"));
  assert.match(evaluate(broken).join("\n"), /does not state who takes the money/);
});

test("a marketplace JSON route that stops serving the payload is caught", () => {
  const broken = fresh();
  // Evaluate the real tree, then break the route's source through a temporary copy would need a filesystem;
  // instead assert the guard names the endpoint if the rewrite disappears.
  broken.config = broken.config.replace('boardRewrite("/market.json", `${BOARD_PREFIX}/market.json`),', "");
  assert.match(evaluate(broken).join("\n"), /no 402board\.com rewrite for \/market\.json/);
});
