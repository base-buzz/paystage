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

test("an llms.txt that stops naming the free APIs is caught", () => {
  const broken = fresh();
  const key = "apps/console/src/app/board-site/llms.txt/route.ts";
  broken.files.set(key, broken.files.get(key).replace('boardUrl("/directory.json")', "removed").replace('boardUrl("/lists")', "removed"));
  assert.match(evaluate(broken).join("\n"), /llms\.txt does not name \/directory\.json/);
});

test("a board page that loses the directory.json link is caught", () => {
  const broken = fresh();
  for (const [key, value] of [...broken.files]) {
    if (key.endsWith(".tsx")) broken.files.set(key, value.replace('href="/directory.json"', 'href="/gone"'));
  }
  assert.match(evaluate(broken).join("\n"), /the board does not link \/directory\.json/);
});

test("a board header that renders the season block again is caught (#1158)", () => {
  const broken = fresh();
  const key = "apps/console/src/app/board-site/page.tsx";
  broken.files.set(key, `${broken.files.get(key)}\n<SeasonCard board={board} />\n`);
  assert.match(evaluate(broken).join("\n"), /season\/arena block/);
});
