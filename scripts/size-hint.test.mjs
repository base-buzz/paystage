import test from "node:test";
import assert from "node:assert/strict";

import { parseSizeHint, sizeHintLabel } from "./lib/size-hint.mjs";

test("parses the four phrases R396 names, with text, number and unit", () => {
  assert.deepEqual(parseSizeHint("Deep research: 8 pages + key passages"), {
    text: "8 pages",
    number: 8,
    unit: "pages",
  });
  assert.deepEqual(parseSizeHint("Crawl a website, lite (up to 5 pages as text): Render up to 5 pages"), {
    text: "up to 5 pages",
    number: 5,
    unit: "pages",
  });
  assert.deepEqual(parseSizeHint("Returns live Google Maps listings priced per page of up to 100 results with surcharges"), {
    text: "up to 100 results",
    number: 100,
    unit: "results",
  });
  assert.deepEqual(parseSizeHint("Latest Shorts of one YouTube channel from its public Shorts page (first ~48 items): video"), {
    text: "first ~48 items",
    number: 48,
    unit: "items",
  });
});

test("parses rows, records, entries and sources, keeping the seller's qualifier", () => {
  assert.deepEqual(parseSizeHint("Paged tire SKU catalogue dump, billed per 100 rows with an optional unit"), {
    text: "billed per 100 rows",
    number: 100,
    unit: "rows",
  });
  assert.deepEqual(parseSizeHint("Batch JSON data enrichment API that accepts up to 100 records"), {
    text: "up to 100 records",
    number: 100,
    unit: "records",
  });
  assert.deepEqual(parseSizeHint("Ranks the top contributors of a GitHub repository, up to 30 entries."), {
    text: "up to 30 entries",
    number: 30,
    unit: "entries",
  });
  assert.deepEqual(parseSizeHint("Searches the web, fetches the top pages and returns up to 5 sources as clean Markdown"), {
    text: "up to 5 sources",
    number: 5,
    unit: "sources",
  });
  assert.deepEqual(parseSizeHint("Extract text from a PDF (URL or base64; max 5MB / 50 pages per call)"), {
    text: "50 pages",
    number: 50,
    unit: "pages",
  });
  assert.deepEqual(parseSizeHint("Facebook Page follower counts for up to 10 Pages"), {
    text: "up to 10 pages",
    number: 10,
    unit: "pages",
  });
});

test("a route without a stated count has no size hint and labels as not stated", () => {
  assert.equal(parseSizeHint(""), null);
  assert.equal(parseSizeHint(null), null);
  assert.equal(parseSizeHint("Fetches a wallet balance on Base mainnet."), null);
  assert.equal(sizeHintLabel(null), "not stated");
  assert.equal(sizeHintLabel({ text: "up to 100 results", number: 100, unit: "results" }), "advertised: up to 100 results");
});

test("does not turn years, ERC codes, comma fragments or truncated words into counts", () => {
  assert.equal(parseSizeHint("Forecasts World Cup 2026 results using Polymarket consensus odds"), null);
  assert.equal(parseSizeHint("ERC-721/ERC-1155 record for Base or Ethereum"), null);
  assert.equal(parseSizeHint("Pagination (limit 1-100, page/offset): uid, hotkey"), null);
  assert.equal(parseSizeHint("What a paper cites: its reference list by DOI (Crossref: up to 100 entrie"), null);
});

test("keeps the first real hint when a skipped year is followed by a count phrase", () => {
  assert.deepEqual(parseSizeHint("Forecasts World Cup 2026 results from up to 12 sources."), {
    text: "up to 12 sources",
    number: 12,
    unit: "sources",
  });
});
