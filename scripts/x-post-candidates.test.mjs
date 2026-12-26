#!/usr/bin/env node
/**
 * Tests for the feature-post candidate list (#1973): the join to the shipped-changes query, the
 * newest-unposted pick, and the two rules that make a candidate postable — a page and a number.
 *
 *   node --test scripts/x-post-candidates.test.mjs
 */
import test from "node:test";
import assert from "node:assert/strict";

import {
  buildCandidates,
  editorialProblems,
  isNumber,
  isPage,
  newestUnposted,
  postedShas,
  validateCandidates,
} from "./x-post-candidates.mjs";

/** The query's row shape (#1952), only the fields the join reads. */
function row(sha, date, rowId, subject = "feat(x): a change") {
  return { sha, date, row: rowId, surface: "apps/console", subject, type: "feat", scope: "x", surfaces: ["apps/console"], tag: null, tags: [], changelog: null };
}

const ROWS = [
  row("aaaa1111222233334444", "2026-12-22", 1903),
  row("bbbb1111222233334444", "2026-12-20", 1291),
  row("cccc1111222233334444", "2026-12-18", 1631),
];

const entry = (sha, over = {}) => ({
  sha,
  page: "https://402board.com/liveness",
  feature: "a feature",
  number: "2 days",
  numberSource: "a file",
  ...over,
});

const good = () => buildCandidates(ROWS, [entry("cccc1111"), entry("aaaa1111"), entry("bbbb1111")]);

test("a page is an absolute http(s) URL with a dotted host", () => {
  assert.equal(isPage("https://402board.com/routes"), true);
  assert.equal(isPage("http://localhost:3000/x"), false, "no dot: not a page a stranger lands on");
  assert.equal(isPage("/routes"), false);
  assert.equal(isPage("402board.com"), false);
  assert.equal(isPage("apps/console/src/app/routes"), false);
  assert.equal(isPage(""), false);
  assert.equal(isPage(null), false);
});

test("a number carries a digit; a label without a figure is not a number", () => {
  assert.equal(isNumber("$0.02"), true);
  assert.equal(isNumber("4,671 hosts"), true);
  assert.equal(isNumber("2 days without a transfer"), true);
  assert.equal(isNumber("many"), false);
  assert.equal(isNumber("  "), false);
  assert.equal(isNumber(undefined), false);
});

test("joins each editorial sha to the query row and orders newest first", () => {
  const items = good();
  assert.deepEqual(items.map((item) => item.sha), [
    "aaaa1111222233334444",
    "bbbb1111222233334444",
    "cccc1111222233334444",
  ]);
  assert.deepEqual(
    { date: items[0].date, row: items[0].row, page: items[0].page, number: items[0].number },
    { date: "2026-12-22", row: 1903, page: "https://402board.com/liveness", number: "2 days" },
  );
});

test("fails by name when a sha is not in the query's output", () => {
  assert.throws(() => buildCandidates(ROWS, [entry("deadbeef")]), /deadbeef is not in the shipped-changes output/);
});

test("fails on a duplicate sha", () => {
  assert.throws(() => buildCandidates(ROWS, [entry("aaaa1111"), entry("aaaa1111")]), /appears twice/);
});

test("fails when the query returned nothing", () => {
  assert.throws(() => buildCandidates([], [entry("aaaa1111")]), /no rows/);
});

test("keeps the query's order for a same-date tie", () => {
  const rows = [row("1111111aaaa", "2026-12-20", 1), row("2222222bbbb", "2026-12-20", 2)];
  const items = buildCandidates(rows, [entry("2222222"), entry("1111111")]);
  assert.deepEqual(items.map((item) => item.sha), ["1111111aaaa", "2222222bbbb"]);
});

test("passes a list where every candidate names a page and a number", () => {
  assert.deepEqual(validateCandidates(good(), { size: 3 }), []);
});

test("fails a candidate with no page", () => {
  const items = good();
  items[1].page = "";
  assert.deepEqual(validateCandidates(items, { size: 3 }), ["candidate 2 (bbbb1111): no page (an absolute http(s) URL is required)"]);
});

test("fails a candidate with no number", () => {
  const items = good();
  items[0].number = "shipped";
  assert.deepEqual(validateCandidates(items, { size: 3 }), ["candidate 1 (aaaa1111): no number to quote"]);
});

test("fails a list that is not newest first", () => {
  const problems = validateCandidates(good().reverse(), { size: 3 });
  assert.ok(problems.length > 0);
  assert.ok(problems.every((problem) => /not newest first/.test(problem)));
});

test("fails the wrong size, a bad date, a duplicate sha and a multi-line feature", () => {
  const items = good();
  items[2].sha = items[0].sha;
  items[1].date = "20-12-2026";
  items[0].feature = "two\nlines";
  const joined = validateCandidates(items, { size: 15 }).join("\n");
  assert.match(joined, /expected 15/);
  assert.match(joined, /duplicate sha/);
  assert.match(joined, /date is not YYYY-MM-DD/);
  assert.match(joined, /one line/);
});

test("fails a committed page or number that drifted from EDITORIAL", () => {
  const editorial = [entry("cccc1111"), entry("aaaa1111"), entry("bbbb1111")];
  const items = good();
  assert.deepEqual(editorialProblems(items, editorial), []);
  items[0].page = "https://paystage.xyz/skills";
  items[1].number = "shipped";
  assert.deepEqual(editorialProblems(items, editorial), [
    "candidate 1 (aaaa1111): page does not match EDITORIAL; run --write to regenerate the list",
    "candidate 2 (bbbb1111): number does not match EDITORIAL; run --write to regenerate the list",
  ]);
});

test("fails an EDITORIAL entry that the committed list does not carry", () => {
  const editorial = [entry("cccc1111"), entry("aaaa1111"), entry("bbbb1111"), entry("dddd1111")];
  assert.deepEqual(editorialProblems(good(), editorial), [
    "EDITORIAL entry dddd1111 is not in the committed list; run --write to regenerate the list",
  ]);
});

test("newestUnposted takes the newest item when nothing is posted", () => {
  const items = [
    { sha: "aaaa11112222", date: "2026-12-22" },
    { sha: "bbbb11112222", date: "2026-12-20" },
    { sha: "cccc11112222", date: "2026-12-18" },
  ];
  assert.equal(newestUnposted(items).sha, "aaaa11112222");
});

test("newestUnposted skips posted shas, matched by prefix in either direction", () => {
  const items = [
    { sha: "aaaa11112222", date: "2026-12-22" },
    { sha: "bbbb11112222", date: "2026-12-20" },
    { sha: "cccc11112222", date: "2026-12-18" },
  ];
  assert.equal(newestUnposted(items, new Set(["aaaa1111"])).sha, "bbbb11112222");
  assert.equal(newestUnposted(items, new Set(["bbbb111122223333"])).sha, "aaaa11112222");
  assert.equal(newestUnposted(items, new Set(["aaaa1111", "bbbb1111", "cccc1111"])), null);
});

test("postedShas reads JSONL entries and a JSON array, including a post's items", () => {
  const jsonl = ["{\"kind\":\"post\",\"sha\":\"aaaa1111\"}", "{\"kind\":\"metrics\",\"id\":\"1\"}"].join("\n");
  assert.deepEqual([...postedShas(jsonl)], ["aaaa1111"]);
  const array = JSON.stringify([{ sha: "BBBB1111" }, { items: [{ sha: "cccc1111" }] }]);
  assert.deepEqual([...postedShas(array)], ["bbbb1111", "cccc1111"]);
});
