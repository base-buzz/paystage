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

test("a home meta description that names a different window than the board ranks is caught (#1156)", () => {
  const broken = fresh();
  const home = broken.inventory.pages.find((page) => page.path === "/");
  assert.ok(home, "the home page must be in the inventory");
  const before = home.description;
  home.description = before.replace("7-day window", "last 24 hours");
  assert.notEqual(home.description, before, "the fixture mutation must change the description");
  assert.match(evaluate(broken).join("\n"), /meta description states "24 hours".*ranks a 7-day window/);
});

test("a home meta description with no window is caught (#1156)", () => {
  const broken = fresh();
  const home = broken.inventory.pages.find((page) => page.path === "/");
  assert.ok(home, "the home page must be in the inventory");
  home.description = home.description.replace("the x402 Observatory's 7-day window", "the x402 Observatory");
  assert.match(evaluate(broken).join("\n"), /meta description states no window/);
});

test("a headline that drops the payee-join coverage is caught (#1156)", () => {
  const broken = fresh();
  const key = "apps/console/src/components/board-site/MarketSections.tsx";
  broken.files.set(key, broken.files.get(key).replaceAll("summary.withKnownPayee", "summary.ranked"));
  assert.match(evaluate(broken).join("\n"), /MarketHeadline is missing summary\.withKnownPayee/);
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

test("a landing page that loses the /scan doorway is caught", () => {
  const broken = fresh();
  const key = "apps/console/src/app/board-site/page.tsx";
  const source = broken.files.get(key);
  assert.ok(source.includes('href="/scan"'), "the real landing page must carry the doorway");
  broken.files.set(key, source.replace('href="/scan"', 'href="/sellers"'));
  assert.match(evaluate(broken).join("\n"), /does not link to \/scan/);
});

test("a seller row without the discovery block is caught", () => {
  const broken = fresh();
  const key = "apps/console/src/app/board-site/sellers/page.tsx";
  broken.files.set(key, broken.files.get(key).replace("<SellerDiscovery", "<MissingDiscovery"));
  assert.match(evaluate(broken).join("\n"), /does not render SellerDiscovery/);
});

test("a discovery cell that drops the explicit not-published label is caught", () => {
  const broken = fresh();
  const key = "apps/console/src/components/board-site/SellerDiscovery.tsx";
  broken.files.set(key, broken.files.get(key).replaceAll("NOT_PUBLISHED_LABEL", '""'));
  assert.match(evaluate(broken).join("\n"), /not published/);
});

test("a board header that renders the season block again is caught (#1158)", () => {
  const broken = fresh();
  const key = "apps/console/src/app/board-site/page.tsx";
  broken.files.set(key, `${broken.files.get(key)}\n<SeasonCard board={board} />\n`);
  assert.match(evaluate(broken).join("\n"), /season\/arena block/);
});

test("a board inventory that advertises /lists is caught", () => {
  const broken = fresh();
  broken.inventory.pages.push({
    path: "/lists",
    file: "../lists/page.tsx",
    title: "Deny lists",
    description: "Sanctions and drainer lists",
    priority: "0.4",
    changeFrequency: "daily",
    navLabel: "Lists",
  });
  assert.match(evaluate(broken).join("\n"), /board-site\.json still lists \/lists/);
});

test("a missing board /lists redirect is caught", () => {
  const broken = fresh();
  broken.config = broken.config.replace(/\{\s*source: "\/lists[^"]*",[\s\S]*?statusCode: 301,\s*\},?/g, "");
  assert.match(evaluate(broken).join("\n"), /no 402board\.com \/lists redirect/);
});

test("a destination page that loses its link back to the board is caught", () => {
  const broken = fresh();
  broken.listsPage = broken.listsPage.replace("https://402board.com", "https://example.com");
  assert.match(evaluate(broken).join("\n"), /does not link back to 402board\.com/);
});
