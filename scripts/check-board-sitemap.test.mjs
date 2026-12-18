#!/usr/bin/env node
/**
 * Negative tests for `scripts/check-board-sitemap.mjs` (#1159).
 *
 * The guard is only real if a 401 and a 404 both make it fail. No network: every fetch is a fake.
 *
 *   node --test scripts/check-board-sitemap.test.mjs
 */
import assert from "node:assert/strict";
import test from "node:test";

import { checkUrls, extractLocs } from "./check-board-sitemap.mjs";

const ok = (url) => async () => ({ status: 200, url });

test("extractLocs reads, trims and dedupes sitemap URLs", () => {
  const xml = `<urlset>
    <url><loc>https://402board.com/</loc></url>
    <url><loc> https://402board.com/sellers </loc></url>
    <url><loc>https://402board.com/sellers</loc></url>
  </urlset>`;
  assert.deepEqual(extractLocs(xml), ["https://402board.com/", "https://402board.com/sellers"]);
});

test("a sitemap URL that answers 401 makes the check fail", async () => {
  const fake = async (url) =>
    url.endsWith("/sellers")
      ? { status: 401, url }
      : { status: 200, url };
  const { broken } = await checkUrls(["https://402board.com/", "https://402board.com/sellers"], fake);
  assert.equal(broken.length, 1);
  assert.equal(broken[0].url, "https://402board.com/sellers");
  assert.equal(broken[0].status, 401);
  assert.match(broken[0].reason, /401/);
});

test("a sitemap URL that answers 404 makes the check fail", async () => {
  const fake = async (url) =>
    url.endsWith("/sellers") ? { status: 404, url } : { status: 200, url };
  const { broken } = await checkUrls(["https://402board.com/", "https://402board.com/sellers"], fake);
  assert.equal(broken.length, 1);
  assert.equal(broken[0].url, "https://402board.com/sellers");
  assert.equal(broken[0].status, 404);
  assert.match(broken[0].reason, /404/);
});

test("all sitemap URLs answering 2xx pass", async () => {
  const urls = ["https://402board.com/", "https://402board.com/sellers", "https://402board.com/method"];
  const { checked, broken } = await checkUrls(urls, ok);
  assert.equal(checked, 3);
  assert.deepEqual(broken, []);
});
