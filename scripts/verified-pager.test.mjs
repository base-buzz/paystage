/**
 * #733: one verified pager, and the failure it exists for.
 *
 * R88: the observatory published `total` in every response and nothing asserted against it, so a
 * 125-provider short walk became a published market line — 4,948 rows recorded where the API said
 * 5,073. These fixtures are the list endpoint without a socket: every `fetchJson` below is a
 * function, so the page loop, the assertion, the cap and their messages run offline.
 *
 * The three required cases are named in the test titles: an exact fit passes, a short walk fails
 * naming both counts, and a walk past the cap fails naming the cap.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import {
  MissingTotalError,
  PageCapError,
  PartialWalkError,
  WalkMismatchError,
  assertComplete,
  formatCount,
  pageUrl,
  walkVerifiedPages,
} from "./lib/verified-pager.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const OBSERVATORY_URL = "https://logicnodes.io/v1/observatory/providers";

/**
 * A deterministic fake list endpoint: it reports `total` and serves `available` rows in offset
 * order, so a short walk is reproducible rather than a race with a real directory.
 */
function listEndpoint({ total, available = total, pageSizeHint = 100 }) {
  return async (url, { offset, limit = pageSizeHint } = {}) => {
    const from = Number(new URL(url).searchParams.get("offset") ?? offset ?? 0);
    const size = Number(new URL(url).searchParams.get("limit") ?? limit ?? pageSizeHint);
    const count = Math.max(0, Math.min(size, available - from));
    return {
      total,
      providers: Array.from({ length: count }, (_, index) => ({ host: `provider-${from + index}.example` })),
    };
  };
}

test("an exact-fit walk passes and returns every row", async () => {
  const walk = await walkVerifiedPages({
    url: OBSERVATORY_URL,
    fetchJson: listEndpoint({ total: 250 }),
    pageSize: 100,
    maxPages: 10,
    label: "observatory list",
    unit: " providers",
  });

  assert.equal(walk.total, 250);
  assert.equal(walk.rows.length, 250);
  assert.equal(walk.pages, 3);
  assert.equal(walk.complete, true);
  // The last page carries the remainder, not a full page re-fetched.
  assert.equal(walk.rows[249].host, "provider-249.example");
});

test("a short walk fails naming both counts — fetched 4,948 of 5,073", async () => {
  // The R88 shape: the API says 5,073, the walk only reaches 4,948 rows before the pages run out.
  const fetchJson = listEndpoint({ total: 5_073, available: 4_948 });

  await assert.rejects(
    () =>
      walkVerifiedPages({
        url: OBSERVATORY_URL,
        fetchJson,
        pageSize: 100,
        maxPages: 200,
        label: "observatory list",
        unit: " providers",
      }),
    (error) => {
      assert.ok(error instanceof PartialWalkError, `expected PartialWalkError, got ${error.name}`);
      assert.equal(error.fetched, 4_948);
      assert.equal(error.total, 5_073);
      assert.match(error.message, /PARTIAL WALK/);
      assert.match(error.message, /fetched 4,948 of 5,073 providers/);
      return true;
    },
  );
});

test("a walk that exceeds the page cap fails naming the cap, not the calendar", async () => {
  // 10,000 rows at 100 per page needs 100 pages; the caller allowed 5.
  await assert.rejects(
    () =>
      walkVerifiedPages({
        url: OBSERVATORY_URL,
        fetchJson: listEndpoint({ total: 10_000 }),
        pageSize: 100,
        maxPages: 5,
        label: "observatory list",
        unit: " providers",
      }),
    (error) => {
      assert.ok(error instanceof PageCapError, `expected PageCapError, got ${error.name}`);
      assert.equal(error.maxPages, 5);
      assert.equal(error.pages, 5);
      assert.equal(error.fetched, 500);
      assert.match(error.message, /PAGE CAP/);
      assert.match(error.message, /cap is 5 page\(s\)/);
      return true;
    },
  );
});

test("a response with no numeric total is refused rather than trusted", async () => {
  await assert.rejects(
    () =>
      walkVerifiedPages({
        url: OBSERVATORY_URL,
        fetchJson: async () => ({ providers: [{ host: "a.example" }] }),
        pageSize: 100,
        maxPages: 5,
      }),
    (error) => {
      assert.ok(error instanceof MissingTotalError);
      assert.match(error.message, /no numeric total/);
      return true;
    },
  );
});

test("an over-read is a mismatch too: fetched equals total, never merely at least it", async () => {
  await assert.rejects(
    () =>
      walkVerifiedPages({
        url: OBSERVATORY_URL,
        fetchJson: async () => ({ total: 2, providers: [{ host: "a" }, { host: "b" }, { host: "c" }] }),
        pageSize: 100,
        maxPages: 5,
      }),
    (error) => {
      assert.ok(error instanceof WalkMismatchError);
      assert.equal(error.fetched, 3);
      assert.equal(error.total, 2);
      assert.match(error.message, /fetched 3 of 2/);
      return true;
    },
  );
});

test("assertComplete is the same assertion for a walk whose loop already exists", () => {
  assert.equal(assertComplete({ fetched: 7, total: 7 }), true);
  assert.throws(
    () => assertComplete({ fetched: 4, total: 7, label: "detail walk", unit: " providers" }),
    (error) => error instanceof PartialWalkError && error.fetched === 4 && error.total === 7,
  );
  assert.throws(() => assertComplete({ fetched: 8, total: 7 }), WalkMismatchError);
});

test("pageUrl keeps existing parameters and sets limit/offset", () => {
  const url = pageUrl("https://example.test/v1/providers?window=7d", { offset: 300, limit: 100 });
  const parsed = new URL(url);
  assert.equal(parsed.searchParams.get("window"), "7d");
  assert.equal(parsed.searchParams.get("limit"), "100");
  assert.equal(parsed.searchParams.get("offset"), "300");
  assert.equal(formatCount(5073), "5,073");
});

/**
 * The rule outlives the pager: a future script that walks the observatory must use this module.
 * This is a static scan, not a network check — it catches the copy-pasted loop before it ships.
 */
test("every observatory-walking script in this repo imports the shared pager", () => {
  // A walker is an executable .mjs that names the observatory endpoint and actually fetches.
  // #788 migrated the walker onto the shared fetch recorder, so `fetchRecorded(` counts as a fetch
  // just as `fetch(` did; committed JSON and metadata name the URL without walking it.
  // Committed JSON and metadata name the URL without walking it, so they are not in this set.
  const walkers = [];
  for (const dir of ["scripts", "bin"]) {
    for (const entry of readdirSync(join(ROOT, dir))) {
      if (!entry.endsWith(".mjs") || entry.endsWith(".test.mjs")) continue;
      const text = readFileSync(join(ROOT, dir, entry), "utf8");
      if (!text.includes("logicnodes.io/v1/observatory/providers")) continue;
      if (!/\bfetch\s*\(/.test(text) && !/\bfetchRecorded\s*\(/.test(text)) continue;
      walkers.push({ file: `${dir}/${entry}`, text });
    }
  }

  assert.deepEqual(
    walkers.map((walker) => walker.file),
    ["scripts/fetch-observatory-endpoints.mjs"],
    "the observatory-walking set changed; migrate the new walker to the shared pager and update this guard",
  );
  for (const walker of walkers) {
    assert.match(walker.text, /from "\.\/lib\/verified-pager\.mjs"/, `${walker.file} must import the shared verified pager`);
    assert.doesNotMatch(
      walker.text,
      /for \(let off = 0; ; off \+=/,
      `${walker.file} must not keep its own ad-hoc observatory page loop beside the shared pager`,
    );
  }
});
