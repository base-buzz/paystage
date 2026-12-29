#!/usr/bin/env node
/**
 * Fixture (#2109): an external-service check that fails transiently once, then succeeds.
 * The counter file (PREPUSH_FIXTURE_COUNTER) proves the gate retried it; the first attempt exits
 * 10 with the same 502 shape that blocked check-faucet-live on #2098.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";

const counterPath = process.env.PREPUSH_FIXTURE_COUNTER;
const count = counterPath && existsSync(counterPath) ? Number(readFileSync(counterPath, "utf8").trim() || "0") : 0;
if (counterPath) writeFileSync(counterPath, String(count + 1));

if (count === 0) {
  console.error("fixture-external: simulated transient external failure — HTTP 502 upstream RPC");
  process.exit(10);
}
console.log("fixture-external: recovered on retry — HTTP 200");
process.exit(0);
