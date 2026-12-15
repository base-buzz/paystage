import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

/**
 * The reachable-surface half of #1036, checked without a DOM.
 *
 * The operator's question was whether the card would be one click away in the table and on the detail page.
 * These tests read the two page sources and the route, so the answer cannot regress to "the card can be
 * built but nothing links to it" — the exact state the row was opened against.
 */
const APP = join(import.meta.dirname, "..");
const read = (...parts) => readFileSync(join(APP, ...parts), "utf8");

const DASHBOARD = read("src/app/dashboard/page.tsx");
const DETAIL = read("src/app/dashboard/passes/[serial]/page.tsx");
const ROUTE = read("src/app/dashboard/passes/[serial]/pkpass/route.ts");
const HANDLER = read("src/lib/pkpass-route.ts");

test("the dashboard's Pass cell is a one-click link to the .pkpass download", () => {
  assert.match(DASHBOARD, /`\/dashboard\/passes\/\$\{pass\.id\}\/pkpass`/);
  assert.match(DASHBOARD, /download=\{card\.ready/);
});

test("the detail page renders Add to Apple Wallet when ready and the reason when not", () => {
  assert.match(DETAIL, /Add to Apple Wallet/);
  assert.match(DETAIL, /readiness\.ready \?/);
  assert.match(DETAIL, /card=unavailable/);
  assert.match(DETAIL, /readiness\.reason/);
  // The button and the absence are in the same branch: never a dead button beside an unavailable card.
  assert.match(DETAIL, /href=\{download\}/);
});

test("the download route is the Apple MIME type with an attachment filename", () => {
  assert.match(ROUTE, /handlePkpassRequest/);
  assert.match(HANDLER, /application\/vnd\.apple\.pkpass/);
  assert.match(HANDLER, /Content-Disposition/);
  assert.match(HANDLER, /attachment; filename=/);
});

test("the route refuses an anonymous session before it touches the store", () => {
  // An API client gets the machine-readable refusal...
  assert.match(HANDLER, /Sign in to download this pass/);
  assert.match(HANDLER, /text\(404, /);
  // ...and a browser download link gets a page instead of a failed file, which is what "Unknown server error" in Safari's
  // download list actually was: a 401 on an attachment.
  assert.match(HANDLER, /wantsHtml/);
  assert.match(HANDLER, /status: 303/);
});
