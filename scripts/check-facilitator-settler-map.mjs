#!/usr/bin/env node
/**
 * The facilitator map must be chain-aware and sourced before its addresses can be used to
 * attribute a settlement (row #1780).
 *
 * Every entry in `data/exclusions/facilitator-addresses.json` must carry:
 *  - `address` — an EVM (0x + 40 hex) or Solana (base58) address, unique across the map;
 *  - `operator` — non-empty;
 *  - `chain` — a non-empty CAIP-2 chain id (or a non-empty list of CAIP-2 ids);
 *  - `source` — a non-empty public source URL;
 *  - `readOn` — a real YYYY-MM-DD read date;
 *  - for entries sourced from x402-list, `sourceOrigin` in the origins x402-list records
 *    (x402scan | swader | manual | facilitator-supported).
 *
 * It also checks the committed R681 settler-set record: every one of the 133 list-only addresses
 * is present in the map, and the map has no duplicate address.
 *
 *   node scripts/check-facilitator-settler-map.mjs [--map FILE] [--states FILE]
 *
 * Exit 0 valid · 1 invalid map (names every offending address/field).
 */
import { readFileSync, existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const argv = process.argv.slice(2);
const value = (name) => {
  const index = argv.indexOf(name);
  return index >= 0 ? argv[index + 1] : undefined;
};
const MAP_PATH = value("--map") ?? join(ROOT, "data/exclusions/facilitator-addresses.json");
const STATE_PATH = value("--states") ?? join(ROOT, "docs/state/r681-settler-sets-2026-12-20.json");

const EVM = /^0x[0-9a-fA-F]{40}$/;
const SOLANA = /^[1-9A-HJ-NP-Za-km-z]{32,48}$/;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const CAIP2 = /^[a-z0-9-]+:[0-9a-zA-Z]{1,64}$/;
const LIST_ORIGINS = new Set(["x402scan", "swader", "manual", "facilitator-supported"]);

let map;
try {
  map = JSON.parse(readFileSync(MAP_PATH, "utf8"));
} catch (error) {
  console.error(`check-facilitator-settler-map: cannot read ${MAP_PATH}: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
}

const problems = [];
if (!Array.isArray(map.entries) || map.entries.length === 0) {
  console.error("check-facilitator-settler-map: the map has no entries array");
  process.exit(1);
}

function validDate(text) {
  if (typeof text !== "string" || !ISO_DATE.test(text)) return false;
  const parsed = new Date(`${text}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === text;
}

const seen = new Map();
for (const [index, entry] of map.entries.entries()) {
  const label = typeof entry?.address === "string" && entry.address.length > 0 ? entry.address : `entries[${index}]`;
  if (!entry || typeof entry !== "object") {
    problems.push(`${label}: entry is not an object`);
    continue;
  }
  if (typeof entry.address !== "string" || !(EVM.test(entry.address) || SOLANA.test(entry.address))) {
    problems.push(`${label}: address is missing or not an EVM/Solana address`);
  } else {
    const key = entry.address.toLowerCase();
    if (seen.has(key)) problems.push(`${label}: duplicate address (also entries[${seen.get(key)}])`);
    else seen.set(key, index);
  }
  if (typeof entry.operator !== "string" || entry.operator.trim().length === 0) {
    problems.push(`${label}: missing operator`);
  }
  if (typeof entry.source !== "string" || !/^https?:\/\//.test(entry.source)) {
    problems.push(`${label}: missing source URL`);
  }
  const chains = Array.isArray(entry.chain) ? entry.chain : typeof entry.chain === "string" ? [entry.chain] : [];
  if (chains.length === 0) problems.push(`${label}: missing chain`);
  for (const chain of chains) {
    if (typeof chain !== "string" || !CAIP2.test(chain)) problems.push(`${label}: invalid chain ${JSON.stringify(chain)}`);
  }
  if (!validDate(entry.readOn)) problems.push(`${label}: missing or invalid readOn (expected YYYY-MM-DD)`);
  const fromList = typeof entry.source === "string" && entry.source.includes("x402-list.com");
  if (fromList) {
    if (typeof entry.sourceOrigin !== "string" || entry.sourceOrigin.length === 0) {
      problems.push(`${label}: x402-list entry has no sourceOrigin`);
    } else if (!LIST_ORIGINS.has(entry.sourceOrigin)) {
      problems.push(`${label}: unknown x402-list sourceOrigin ${entry.sourceOrigin}`);
    }
  }
}

if (existsSync(STATE_PATH)) {
  try {
    const state = JSON.parse(readFileSync(STATE_PATH, "utf8"));
    const listOnly = state?.overlap?.listOnlyAddresses;
    if (Array.isArray(listOnly)) {
      if (listOnly.length !== 133) problems.push(`R681 state lists ${listOnly.length} list-only addresses, expected 133`);
      for (const address of listOnly) {
        const entry = map.entries.find((row) => row?.address?.toLowerCase() === String(address).toLowerCase());
        if (!entry) problems.push(`${address}: R681 list-only address is absent from the map`);
        else if (entry.sourceOrigin == null) problems.push(`${address}: R681 list-only address has no recorded x402-list sourceOrigin`);
      }
    }
  } catch (error) {
    problems.push(`cannot read R681 state record ${STATE_PATH}: ${error instanceof Error ? error.message : String(error)}`);
  }
}

if (problems.length > 0) {
  console.error(`check-facilitator-settler-map: ${problems.length} problem(s):`);
  for (const problem of problems) console.error(`  - ${problem}`);
  process.exit(1);
}
const origins = new Map();
for (const entry of map.entries) {
  if (entry.sourceOrigin) origins.set(entry.sourceOrigin, (origins.get(entry.sourceOrigin) ?? 0) + 1);
}
const operators = new Set(map.entries.map((entry) => entry.operator));
console.log(
  `check-facilitator-settler-map: ok — ${map.entries.length} unique addresses, ${operators.size} operators, all with operator, chain, source and readOn` +
    (origins.size > 0 ? ` (x402-list origins: ${[...origins.entries()].map(([k, v]) => `${k} ${v}`).join(", ")})` : ""),
);
process.exit(0);
