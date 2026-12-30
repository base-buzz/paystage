#!/usr/bin/env node
// Print the parsed Richmond County fixture records as JSONL.
//   node apps/recordseal/sources/us-ny-richmond/extract.mjs [--fixtures <dir>] [--summary]

import { parseFixtures } from "./parser.mjs";

const args = process.argv.slice(2);
let fixturesDir;
for (let i = 0; i < args.length; i++) {
  if (args[i] === "--fixtures") fixturesDir = args[++i];
}
const result = fixturesDir ? parseFixtures(fixturesDir) : parseFixtures();
if (args.includes("--summary")) {
  console.log(JSON.stringify({ source: result.source, summary: result.summary, skipped: result.skipped }, null, 2));
} else {
  for (const record of result.records) console.log(JSON.stringify(record));
}
