#!/usr/bin/env node
/**
 * 402board's no-invention gate (#553).
 *
 * The board's whole claim is "every number was derived from a query at request time, and every settlement links to
 * Basescan". Both are properties of source shape, not of a runtime assertion, so they are checkable here:
 *
 *   1. no settlement literal — a 32-byte tx hash or a `basescan.org/tx/…` URL may not appear in the page or the model.
 *      A hand-pasted row is the one failure mode that would make the board a lie, and it always looks like this;
 *   2. one data path — `src/lib/board.ts` reads through `selectRowsStrict` from `@/lib/supabase` and holds the only
 *      `fetch`-free query string; the page must not fetch anything itself;
 *   3. the numbers come from the derivation — the page must import `deriveBoard` (through `readBoard`) and the method
 *      note must be the module's sentence, so the copy cannot drift from the rule;
 *   4. the vocabulary is present and distinct — `no settlement attributed` must exist as a status token and must not
 *      be spelled as a failure ("failing", "dead", "inactive") anywhere in the board's copy;
 *   5. the empty board says zero in a sentence, and the unavailable board says "unavailable" — never `0`.
 *
 * Runs in `scripts/ci-local.mjs` before the build, so a fabricated row or a lost empty state is red at the desk.
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const FILES = {
  model: join(ROOT, "apps/console/src/lib/board-model.ts"),
  read: join(ROOT, "apps/console/src/lib/board.ts"),
  page: join(ROOT, "apps/console/src/app/board/page.tsx"),
  method: join(ROOT, "apps/console/src/app/board/method/page.tsx"),
};

const failures = [];
const fail = (message) => failures.push(message);

function read(path, label) {
  if (!existsSync(path)) {
    fail(`${label} is missing at ${path}`);
    return "";
  }
  return readFileSync(path, "utf8");
}

const model = read(FILES.model, "the board model");
const reader = read(FILES.read, "the board's data read");
const page = read(FILES.page, "the board page");
const method = read(FILES.method, "the method note");

/** 1. A settlement literal is a fabricated row. The only hex allowed is in the USDC address constant. */
const TX_LITERAL = /0x[0-9a-fA-F]{64}/;
const BASESCAN_TX_LITERAL = /basescan\.org\/tx\/[0-9a-fA-F]/;
for (const [name, source] of Object.entries({ model, reader, page, method })) {
  for (const line of source.split("\n")) {
    if (TX_LITERAL.test(line)) fail(`${name}: contains a 32-byte hash literal — a settlement must come from the query`);
    if (BASESCAN_TX_LITERAL.test(line)) fail(`${name}: hardcodes a Basescan tx URL — use BASESCAN_TX()`);
  }
}

/** 2. One data path: the reader uses the shared Supabase helper and the page does not talk to the network. */
if (reader && !/selectRowsStrict/.test(reader)) fail("board.ts does not read through selectRowsStrict()");
if (reader && !/from "@\/lib\/supabase"/.test(reader)) fail("board.ts does not import the shared Supabase helper");
if (reader && /\bfetch\s*\(/.test(reader)) fail("board.ts calls fetch() directly — the query belongs in one helper");
if (page && /\bfetch\s*\(/.test(page)) fail("page.tsx calls fetch() — the page renders readBoard(), it does not query");
if (page && !/readBoard/.test(page)) fail("page.tsx does not render readBoard()");
if (method && !/read\.query/.test(method)) fail("the method page does not print the query it ran");

/** 3. The copy is the module's sentence, not a second version of it. */
for (const [name, source] of Object.entries({ page, method })) {
  if (!/BOARD_METHOD_SUMMARY/.test(source)) fail(`${name}: does not use BOARD_METHOD_SUMMARY`);
  if (!/ATTRIBUTION_RULE/.test(source)) fail(`${name}: does not use ATTRIBUTION_RULE`);
}
if (model) {
  for (const token of ["verified", "unverified", "no settlement attributed"]) {
    if (!model.includes(token)) fail(`board-model.ts is missing the status token "${token}"`);
  }
}

/** 4. The empty state and the unavailable state must not read as each other, and neither is a cause of death. */
const DEATH_WORDS = [/\bfailing\b/i, /\bdead\b/i, /\binactive\b/i, /\babandoned\b/i];
for (const [name, source] of Object.entries({ model, page, method })) {
  for (const line of source.split("\n")) {
    if (DEATH_WORDS.some((pattern) => pattern.test(line))) fail(`${name}: uses a cause-of-death word: ${line.trim().slice(0, 80)}`);
  }
}
if (page && !/attributedSentence/.test(page)) fail("page.tsx does not render the zero-settlement sentence from the model");
if (page && !/INDEX_UNAVAILABLE_TITLE/.test(page)) fail("page.tsx does not render the unavailable state");
if (model && !/An unreadable index is not an empty one/.test(model)) {
  fail("the model no longer says an unreadable index is not an empty one");
}

/** 5. Every ranked row links to a settlement; the model must keep the hash on the row. */
if (model && !/lastTx/.test(model)) fail("board-model.ts dropped the row's settlement hash — a row could render without a link");
if (page && !/BASESCAN_TX\(row\.lastTx\)/.test(page)) fail("page.tsx does not link a row to its own settlement");

if (failures.length > 0) {
  console.error("check-board: FAIL");
  for (const message of failures.slice(0, 20)) console.error(`  - ${message}`);
  if (failures.length > 20) console.error(`  … and ${failures.length - 20} more`);
  process.exit(1);
}

console.log(
  "check-board: ok — no settlement literals, one Supabase read, method note from the module, empty and unavailable states distinct",
);
