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

test("a route view that loses the published-is-not-live sentence is caught", () => {
  const broken = fresh();
  const key = "apps/console/src/app/board-site/routes/page.tsx";
  assert.ok(broken.files.has(key), "the routes page must be part of the loaded tree");
  broken.files.set(key, broken.files.get(key).replaceAll("ROUTE_PROVENANCE_NOTICE", "no provenance"));
  assert.match(evaluate(broken).join("\n"), /ROUTE_PROVENANCE_NOTICE/);
});

test("a market row link no longer gated by hasRouteHost is caught", () => {
  const broken = fresh();
  const key = "apps/console/src/components/board-site/MarketSections.tsx";
  assert.ok(broken.files.has(key), "MarketSections.tsx must be part of the loaded tree");
  broken.files.set(key, broken.files.get(key).replace(/hasRouteHost\(row\.host\)/g, "true"));
  assert.match(evaluate(broken).join("\n"), /published-routes link is not gated/);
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

test("a seller card that drops the refund term is caught", () => {
  const broken = fresh();
  const key = "apps/console/src/app/board-site/seller/[address]/page.tsx";
  broken.files.set(key, broken.files.get(key).replaceAll("RefundTermSection", "RemovedWidget"));
  assert.match(evaluate(broken).join("\n"), /seller card does not render RefundTermSection/);
});

test("a seller list without a refund term per seller is caught", () => {
  const broken = fresh();
  const key = "apps/console/src/app/board-site/sellers/page.tsx";
  broken.files.set(key, broken.files.get(key).replaceAll("RefundTermInline", "RemovedWidget"));
  assert.match(evaluate(broken).join("\n"), /seller list does not render a refund term/);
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
test("a nav page hidden from the sitemap is caught (#1159)", () => {
  const broken = fresh();
  const sellers = broken.inventory.pages.find((page) => page.path === "/sellers");
  assert.ok(sellers, "the inventory must keep /sellers");
  sellers.indexable = false;
  assert.match(evaluate(broken).join("\n"), /public seller list \/sellers is hidden from the sitemap\/robots/);
});

test("a header nav entry hidden from the sitemap is caught (#1159)", () => {
  const broken = fresh();
  const method = broken.inventory.pages.find((page) => page.path === "/method");
  assert.ok(method, "the inventory must keep /method");
  method.indexable = false;
  assert.match(evaluate(broken).join("\n"), /in the header nav but hidden from the sitemap\/robots/);
});

test("removing the discovery toll from the board page is caught", () => {
  const broken = fresh();
  const key = "apps/console/src/app/board-site/page.tsx";
  broken.files.set(key, broken.files.get(key).replace("<DiscoveryToll />", ""));
  assert.match(evaluate(broken).join("\n"), /DiscoveryToll/);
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
