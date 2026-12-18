#!/usr/bin/env node
/**
 * #638's guard: the last-hour feed may not become the thing it was built to avoid.
 *
 * Five properties, all of source shape or committed data, so they are checkable without a
 * network and without a running board:
 *
 *   1. the join is local — the transport module carries the only `eth_getLogs` call and never
 *      reads the watchlist or loops over addresses; a query per address is a failed
 *      implementation and has to be red here, not in review;
 *   2. no request-time ops dependency — no feed module names `/work/ops`, reads a file, or
 *      env-gates a path, because a deploy must not depend on the ops tree;
 *   3. the watched fixture is valid and bounded — unique 40-hex addresses, a header that
 *      names the 5,073/coverage limit, under 300 KB;
 *   4. the replay is labelled and real — `replay, not live` in the copy, a one-hour window,
 *      cards capped at the render limit and every card carrying a tx hash;
 *   5. the burst rule is tested — a synthetic >10-in-10 s case that asserts one card and the
 *      count, and the boundary case that ten stays ten.
 *
 * No network, no build output. Runs in `scripts/ci-local.mjs`'s fast pass.
 */
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const FILES = {
  pure: join(ROOT, "apps/console/src/lib/settlements-feed.ts"),
  transport: join(ROOT, "apps/console/src/lib/settlements-rpc-core.ts"),
  reader: join(ROOT, "apps/console/src/lib/settlements-rpc.ts"),
  page: join(ROOT, "apps/console/src/app/board/page.tsx"),
  component: join(ROOT, "apps/console/src/components/SettlementsFeedSection.tsx"),
  sitePage: join(ROOT, "apps/console/src/app/board-site/page.tsx"),
  watchlist: join(ROOT, "apps/console/src/lib/payto-watchlist.generated.json"),
  replay: join(ROOT, "apps/console/src/lib/settlements-feed-replay.generated.json"),
  test: join(ROOT, "apps/console/tests/settlements-feed.test.ts"),
  generator: join(ROOT, "bin/payto-watchlist.mjs"),
  replayGenerator: join(ROOT, "bin/settlements-feed-replay.mjs"),
};
const MAX_WATCHLIST_BYTES = 300 * 1024;
const FEED_CARD_LIMIT = 40;
/**
 * #728: the page's window is a duration. The guard mirrors it from the lib it guards rather than restating a block count — a guard with
 * its own copy of the constant is how the six-minute window passed for an hour.
 */
const WINDOW_SECONDS = 3_600;
const BLOCK_SECONDS = 0.2;
const HOUR_BLOCKS = Math.ceil(WINDOW_SECONDS / BLOCK_SECONDS);

const failures = [];
const fail = (message) => failures.push(message);
const read = (path, label) => {
  if (!existsSync(path)) {
    fail(`${label} is missing at ${path}`);
    return "";
  }
  return readFileSync(path, "utf8");
};
const readJson = (path, label) => {
  const text = read(path, label);
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch (error) {
    fail(`${label} is not valid JSON: ${error instanceof Error ? error.message : String(error)}`);
    return null;
  }
};

const pure = read(FILES.pure, "the pure feed module");
const transport = read(FILES.transport, "the log transport");
const reader = read(FILES.reader, "the feed reader");
const page = read(FILES.page, "the board page");
const component = read(FILES.component, "the feed component");
const sitePage = read(FILES.sitePage, "the 402board home page");
const test = read(FILES.test, "the feed test");
const generator = read(FILES.generator, "the watchlist generator");
const replayGenerator = read(FILES.replayGenerator, "the replay generator");
const watchlist = readJson(FILES.watchlist, "the watched-payTo fixture");
const replay = readJson(FILES.replay, "the replay fixture");

/** 1. One log filter, no per-address query. */
const getLogsCalls = (transport.match(/post\([^)]*"eth_getLogs"/g) ?? []).length;
if (getLogsCalls === 0) fail("settlements-rpc-core.ts has no eth_getLogs call — the feed cannot read logs");
if (getLogsCalls > 1) fail(`settlements-rpc-core.ts has ${getLogsCalls} eth_getLogs call sites; the transport should issue one filter per chunk from one place`);
if (transport && !/from "\.[^"]*settlements-feed"/.test(transport)) fail("the transport does not import the pure module — its types should come from there");
if (/\.addresses\b/.test(transport)) fail("the transport module walks watchlist addresses — a per-address query is a failed implementation");
if (/payto-watchlist/.test(transport)) fail("the transport imports the watchlist — the join belongs in the pure module");
if (/\bfetch\s*\(/.test(pure)) fail("the pure module calls fetch — it must stay testable with literals");
if (transport && !/CHUNK_BLOCKS/.test(transport)) fail("the transport no longer chunks the range — a one-shot hour request is not the documented strategy");
if (transport && !/fromBlock[\s\S]{0,120}toBlock/.test(transport)) fail("the transport has no fromBlock/toBlock range filter");

/** 2. No request-time ops path, no file read in the feed modules. */
for (const [label, source] of Object.entries({ pure, transport, reader })) {
  if (/\/work\/ops/.test(source)) fail(`${label} names /work/ops — a deploy must not depend on the ops tree`);
  if (/node:fs|readFileSync|readFile\s*\(/.test(source)) fail(`${label} reads a file at request time; the fixture is an import`);
}
if (reader && !/from "\.\/payto-watchlist\.generated\.json"/.test(reader)) fail("the reader does not import the committed watchlist fixture");

/** 3. The watched fixture is valid, bounded and says what it leaves out. */
if (watchlist) {
  if (!Array.isArray(watchlist.addresses) || watchlist.addresses.length === 0) fail("the watchlist holds no addresses");
  else {
    const seen = new Set();
    for (const entry of watchlist.addresses) {
      const payTo = String(entry?.payTo ?? "");
      if (!/^0x[0-9a-fA-F]{40}$/.test(payTo)) {
        fail(`watchlist entry has a malformed payTo: ${payTo.slice(0, 12)}`);
        break;
      }
      if (seen.has(payTo.toLowerCase())) {
        fail(`watchlist repeats ${payTo}`);
        break;
      }
      seen.add(payTo.toLowerCase());
      if (typeof entry.host !== "string" || entry.host.trim() === "") {
        fail(`watchlist entry ${payTo} has no seller host`);
        break;
      }
    }
  }
  if (typeof watchlist.header !== "string" || !watchlist.header.includes("5,073")) {
    fail('the watchlist header does not say the 5,073 is a provider count (the row\'s premise, stated)');
  }
  if (typeof watchlist.header !== "string" || !/coverage limit|An address with no recovered payTo is not watched/i.test(watchlist.header)) {
    fail("the watchlist header does not state its coverage limit");
  }
  const bytes = statSync(FILES.watchlist).size;
  if (bytes > MAX_WATCHLIST_BYTES) fail(`the watchlist is ${(bytes / 1024).toFixed(0)} KB, over the ${MAX_WATCHLIST_BYTES / 1024} KB bound`);
  if (!/payload|fixture/i.test(generator) && !/payto-watchlist/.test(generator)) fail("the watchlist generator is not the committed generator");
  if (!/joined|join/i.test(generator)) fail("the watchlist generator does not explain the host join");
}

/** 4. The replay is labelled, one hour, bounded and backed by real transactions. */
if (replay) {
  if (replay.label !== "replay, not live") fail(`the replay fixture is labelled "${replay.label}", not "replay, not live"`);
  /**
   * #728: "one hour" is a duration, not a block count. The replay may have been generated at any block time, so the guard accepts a
   * window within a tenth of an hour of the claimed duration instead of demanding a constant — and still refuses a window that is
   * obviously not an hour (the old fixture was six minutes and passed this check).
   */
  const replayBlocks = replay.window ? replay.window.toBlock - replay.window.fromBlock + 1 : 0;
  const claimedSeconds = replay.window?.from && replay.window?.to
    ? (Date.parse(replay.window.to) - Date.parse(replay.window.from)) / 1000
    : null;
  const withinAnHour = claimedSeconds !== null ? Math.abs(claimedSeconds - WINDOW_SECONDS) <= WINDOW_SECONDS / 10 : replayBlocks >= HOUR_BLOCKS;
  if (!replay.window || !withinAnHour) {
    fail(`the replay window is not one hour of Base blocks (${replayBlocks} blocks${claimedSeconds !== null ? `, ${Math.round(claimedSeconds)} s` : ""})`);
  }
  if (!replay.totals || !(replay.totals.transfers1h > 0)) fail("the replay claims no transfers — it cannot stand in for a live hour");
  if (!Array.isArray(replay.cards) || replay.cards.length === 0) fail("the replay has no cards");
  else {
    if (replay.cards.length > FEED_CARD_LIMIT) fail(`the replay carries ${replay.cards.length} cards, over the ${FEED_CARD_LIMIT} render cap`);
    for (const card of replay.cards) {
      if (!/^0x[0-9a-f]{64}$/.test(String(card?.tx ?? ""))) {
        fail("a replay card has no transaction hash — a replay card must still link to a real transfer");
        break;
      }
      if (!card?.seller) {
        fail("a replay card has no seller");
        break;
      }
    }
  }
}
if (component && !/feed\.label|REPLAY_LABEL|replay, not live/.test(component)) fail("the component does not render the replay label — the label is part of the done-when");
if (component && !/feed\.mode === "replay"/.test(component)) fail("the component does not branch on the replay mode");
/**
 * Both board roots must still **carry** the feed — but since #board-cpu (2026-12-03) it is fetched by the browser after paint, not rendered into the
 * request. So the assertion is that the section is reachable from both pages through the client wrapper, and that the wrapper is what fetches the
 * snapshot; requiring `readSettlementsFeed` in a page would now be asserting the bug the change removed.
 */
if (!/SettlementsFeedLive|SettlementsFeedSection/.test(page)) fail("the board page does not carry the feed");
if (!/SettlementsFeedLive|SettlementsFeedSection/.test(sitePage)) fail("402board.com's home does not render the feed");
if (/readSettlementsFeed\(/.test(page) || /readSettlementsFeed\(/.test(sitePage)) {
  fail("a board page reads the feed server-side — that is the request-time walk that hung 402board.com (#board-cpu)");
}
/**
 * The asset the panel fetches must exist and match the committed replay — a 404 is a broken panel, and it is what shipped once.
 */
{
  const asset = join(ROOT, "apps/console/public/settlements-feed.json");
  if (!existsSync(asset)) fail("public/settlements-feed.json is missing — the board's feed fetch would 404");
  else {
    try {
      const emitted = JSON.parse(readFileSync(asset, "utf8"));
      const replayNow = JSON.parse(readFileSync(FILES.replay, "utf8"));
      if (!Array.isArray(emitted.cards)) fail("public/settlements-feed.json has no cards array");
      else if (emitted.generatedAt !== replayNow.generatedAt) {
        fail("public/settlements-feed.json is stale against the committed replay — run apps/console/scripts/emit-settlements-feed.mjs");
      }
    } catch (error) {
      fail(`public/settlements-feed.json is not readable JSON — ${error instanceof Error ? error.message : String(error)}`);
    }
  }
}
const live = join(ROOT, "apps/console/src/components/SettlementsFeedLive.tsx");
if (!existsSync(live)) fail("the client feed component is missing");
else {
  const wrapper = readFileSync(live, "utf8");
  if (!/settlements-feed\.json/.test(wrapper)) fail("the client feed does not fetch the snapshot asset");
  if (!/"use client"/.test(wrapper)) fail("the client feed is not a client component");
}
if (reader && !/replayResult|replayFeed/.test(reader)) fail("the reader has no cold→replay fallback");
if (replayGenerator && !/collapseBursts|decodeTransferLogs/.test(replayGenerator)) {
  fail("the replay generator does not run the card derivation it claims to replay");
}

/** 5. The burst rule has a synthetic test with one card and the count. */
if (test) {
  if (!/12 transfers in 10 s as exactly one/.test(test) || !/toHaveLength\(1\)/.test(test)) {
    fail("the burst test does not assert exactly one card");
  }
  if (!/count: 12|count\)\.toBe\(12\)|\{ kind: "burst", count: 12/.test(test)) fail("the burst test does not assert the count");
  if (!/exactly ten transfers as ten cards/.test(test)) fail("the boundary (ten stays ten) is untested");
}

/** 6. The page puts the feed above the 24-hour table, and no feed module holds a payment path. */
if (page) {
  /** The order rule stands; the marker is the client wrapper now (#board-cpu): the page must not call the server reader. */
  const feedAt = page.indexOf("<SettlementsFeedLive");
  const tableAt = page.indexOf("<BoardTable");
  if (feedAt < 0) fail("the board page does not render the settlements feed");
  else if (tableAt >= 0 && feedAt > tableAt) fail("the feed renders below the 24-hour table; the last hour should lead");
  if (/readSettlementsFeed\(/.test(page)) fail("the page calls readSettlementsFeed() at request time (#board-cpu)");
}
for (const [label, source] of Object.entries({ pure, transport, reader })) {
  if (/sendTransaction|writeContract|privateKey|mnemonic|signTransaction/.test(source)) {
    fail(`${label} contains a wallet/payment path — this feed is read-only chain data`);
  }
}

if (failures.length > 0) {
  console.error("check-settlements-feed: FAIL");
  for (const message of failures.slice(0, 20)) console.error(`  - ${message}`);
  if (failures.length > 20) console.error(`  … and ${failures.length - 20} more`);
  process.exit(1);
}

const addressCount = watchlist?.addresses?.length ?? 0;
const replayCards = replay?.cards?.length ?? 0;
console.log(
  `check-settlements-feed: ok — local join over ${addressCount} watched payTos, one chunked log filter, ` +
    `burst test + boundary, replay labelled "replay, not live" with ${replayCards} real cards`,
);
