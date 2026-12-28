#!/usr/bin/env node
/** Fixture (#2109): a deterministic check failure. The gate must block it and must not retry it. */
import { existsSync, readFileSync, writeFileSync } from "node:fs";

const counterPath = process.env.PREPUSH_FIXTURE_COUNTER;
const count = counterPath && existsSync(counterPath) ? Number(readFileSync(counterPath, "utf8").trim() || "0") : 0;
if (counterPath) writeFileSync(counterPath, String(count + 1));

console.error("fixture-deterministic: generated copy drifted from the committed source");
process.exit(1);
