#!/usr/bin/env node
/** Fixture (#2109): an external-service check whose live host stays down for every bounded attempt. */
import { existsSync, readFileSync, writeFileSync } from "node:fs";

const counterPath = process.env.PREPUSH_FIXTURE_COUNTER;
const count = counterPath && existsSync(counterPath) ? Number(readFileSync(counterPath, "utf8").trim() || "0") : 0;
if (counterPath) writeFileSync(counterPath, String(count + 1));

console.error(`fixture-external: simulated persistent outage — HTTP 502 on attempt ${count + 1}`);
process.exit(10);
