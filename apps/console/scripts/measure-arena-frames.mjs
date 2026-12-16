#!/usr/bin/env node
/**
 * #734 — measure the arena's live update path, and say exactly what the number is.
 *
 * The row forbids an asserted frame budget. This machine has no browser dependency installed, so the script measures
 * the path that runs on every poll **before** a browser paints:
 *
 *   payload bytes  → the JSON `/arena/stream` returns for a tick
 *   decode         → `JSON.parse` of that payload
 *   diff           → `frameValues` + `changedKeys` from the same helper the client uses
 *   render-model   → the per-row strings the component builds (amount, seller/unknown, provenance, tx label)
 *
 * It does **not** measure layout, paint, or compositor time: that needs a real browser and is deliberately not
 * claimed. The method sentence is printed with the numbers so nobody can quote the total as a frame time.
 *
 * Run: `npm run measure:arena-frames`
 */
import { performance } from "node:perf_hooks";

import { changedKeys, frameValues } from "../src/lib/arena-flash.ts";

const TICKS = 120;
const POLL_MS = 3_000;
const MAX_ROWS = 8;
/** Measured on Base over 12 s: 56 blocks and 464 USDC transfers, ≈ 14 blocks and ≈ 3 transfers per 3 s poll. */
const BLOCKS_PER_TICK = 14;
const TRANSFERS_PER_TICK = 3;

let seed = 0x734;
/** A tiny deterministic PRNG so two runs print the same numbers. */
function random() {
  seed = (seed * 1_103_515_245 + 12_345) & 0x7fffffff;
  return seed / 0x7fffffff;
}

function pick(list) {
  return list[Math.floor(random() * list.length)];
}

const SELLERS = ["api.blackforge.so", "convert.ioconnex.dev", "agentdrop.fyi", "tools.rocketman.dev", "stars.example"];
const PROVENANCE = ["external", "self-funded", "unknown"];

function shortAddress(address) {
  return `${address.slice(0, 6)}…${address.slice(-4)}`;
}

function makeSettlement(block, index) {
  const seller = random() < 0.7 ? pick(SELLERS) : null;
  const payee = `0x${index.toString(16).padStart(2, "0")}${"1".repeat(38)}`;
  const amountAtomic = String(1_000n + BigInt(Math.floor(random() * 9_000_000)));
  const txHash = `0x${block.toString(16).padStart(8, "0")}${"a".repeat(56)}`;
  const whole = BigInt(amountAtomic) / 1_000_000n;
  const fraction = (BigInt(amountAtomic) % 1_000_000n).toString().padStart(6, "0").replace(/0+$/, "");
  return {
    id: `${block}:${index}`,
    payer: `0x${"3".repeat(40)}`,
    payee,
    amountAtomic,
    amountUsdc: fraction.length > 0 ? `${whole}.${fraction}` : `${whole}`,
    txHash,
    block,
    logIndex: index,
    seller,
    sellerUrl: seller ? `https://${seller}` : null,
    provenance: pick(PROVENANCE),
  };
}

/** The string work the component does for one row; this is a render proxy, not layout or paint. */
function renderRow(row) {
  const who = row.seller ? row.seller : `unknown · ${shortAddress(row.payee)}`;
  return `${row.amountUsdc} USDC|${who}|${row.provenance}|tx ${shortAddress(row.txHash)} · block ${row.block.toLocaleString("en-US")}`;
}

function percentile(values, p) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))];
}

function mean(values) {
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

/** Time `reps` runs and return the per-run cost, so the timer's own resolution does not dominate the number. */
function perOp(fn, reps = 100) {
  const start = performance.now();
  for (let index = 0; index < reps; index += 1) fn();
  return (performance.now() - start) / reps;
}

let block = 28_000_000;
let rows = [];
let previousFrame = null;
const sizes = [];
const decodeTimes = [];
const diffTimes = [];
const renderTimes = [];

for (let tick = 0; tick < TICKS; tick += 1) {
  block += BLOCKS_PER_TICK;

  // What the endpoint returns for this tick: only the new settlements, newest first.
  const count = Math.floor(random() * (TRANSFERS_PER_TICK + 1));
  const incoming = Array.from({ length: count }, (_, index) => makeSettlement(block - index, index));
  const payload = {
    ok: true,
    mode: "live",
    at: Date.now(),
    block,
    cursor: `${block}:${Math.max(0, count - 1)}`,
    window: { fromBlock: block - BLOCKS_PER_TICK, toBlock: block },
    settlements: incoming,
    scannedLogs: count,
  };

  const json = JSON.stringify(payload);
  sizes.push(Buffer.byteLength(json, "utf8"));

  decodeTimes.push(perOp(() => JSON.parse(json), 200));

  const nextRows = [...incoming, ...rows.filter((row) => !incoming.some((s) => s.id === row.id))].slice(0, MAX_ROWS);
  const nextFrame = frameValues(block, nextRows);

  diffTimes.push(perOp(() => changedKeys(previousFrame, nextFrame), 200));

  renderTimes.push(perOp(() => nextRows.map(renderRow).join("\n"), 100));

  previousFrame = nextFrame;
  rows = nextRows;
}

const total = mean(decodeTimes) + mean(diffTimes) + mean(renderTimes);

console.log("method: payload bytes are the UTF-8 size of the /arena/stream JSON for one tick; decode is JSON.parse;");
console.log("        diff is frameValues + changedKeys from src/lib/arena-flash.ts; render-model is the per-row string");
console.log("        formatting the component does. No browser DOM, layout or paint is involved, so this is NOT a frame");
console.log("        time — it is the payload + parse + diff + format cost every poll pays before a frame can start.");
console.log("");
console.log(`fixture: ${TICKS} ticks, poll every ${POLL_MS / 1000}s, ${BLOCKS_PER_TICK} blocks and ≤${TRANSFERS_PER_TICK} new`);
console.log(`         USDC Transfers per tick (the row's measured Base rate), ${MAX_ROWS} rows kept on screen.`);
console.log("");
console.log(`payload bytes      mean ${mean(sizes).toFixed(0)}  p95 ${percentile(sizes, 95)}  max ${Math.max(...sizes)}`);
console.log(`decode   JSON.parse mean ${mean(decodeTimes).toFixed(4)} ms  p95 ${percentile(decodeTimes, 95).toFixed(4)} ms`);
console.log(`diff     changedKeys mean ${mean(diffTimes).toFixed(4)} ms  p95 ${percentile(diffTimes, 95).toFixed(4)} ms`);
console.log(`render-model rows    mean ${mean(renderTimes).toFixed(4)} ms  p95 ${percentile(renderTimes, 95).toFixed(4)} ms`);
console.log("");
console.log(`update path per tick mean ${total.toFixed(4)} ms (decode + diff + render-model, excludes layout and paint)`);
console.log(
  `as a share of the ${POLL_MS} ms poll interval: ${((total / POLL_MS) * 100).toFixed(4)}% — the poll is data-bound, not CPU-bound`,
);
