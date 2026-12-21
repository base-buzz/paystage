#!/usr/bin/env node
/**
 * Two provenance assertions in one check.
 *
 *   1. docs/PROVENANCE.md still matches the files whose bytes the safety claims rest on (size + sha256;
 *      `mtime` is recorded context only, because git does not preserve mtimes across clones).
 *   2. No public aggregate counts a source it cannot name. Every source literal a public count reads
 *      must be a label from `apps/console/src/lib/provenance.ts` or a legacy value mapped on read.
 *      The two source-of-truth files must agree with each other, so adding a label to one and not the
 *      other is red here rather than a silent split in the counts.
 *
 *   node scripts/check-provenance-table.mjs
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { FILES, provenanceRows } from "./gen-provenance-table.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const TABLE = join(ROOT, "docs/PROVENANCE.md");

let text;
try {
  text = readFileSync(TABLE, "utf8");
} catch {
  console.error("provenance-table: docs/PROVENANCE.md is missing — run node scripts/gen-provenance-table.mjs");
  process.exit(1);
}

const parsed = new Map();
for (const match of text.matchAll(/^\| \[`([^`]+)`\]\([^)]+\) \| (\d+) \| [^|]+ \| `([0-9a-f]{64})` \|$/gm)) {
  parsed.set(match[1], { size: Number(match[2]), sha256: match[3] });
}

const problems = [];
for (const expected of provenanceRows(ROOT)) {
  const row = parsed.get(expected.file);
  if (!row) {
    problems.push(`${expected.file}: no row in docs/PROVENANCE.md`);
  } else if (row.size !== expected.size || row.sha256 !== expected.sha256) {
    problems.push(
      `${expected.file}: table says ${row.size} bytes / ${row.sha256.slice(0, 12)}…, file is ${expected.size} bytes / ${expected.sha256.slice(0, 12)}…`,
    );
  }
}

for (const file of parsed.keys()) {
  if (!FILES.includes(file)) problems.push(`${file}: row is in the table but not in the generator's file list`);
}

// ---------------------------------------------------------------------------
// The provenance vocabulary, and every public aggregate that counts a source.
// ---------------------------------------------------------------------------

const CANONICAL = ["dev-loadgen", "our-probe", "operator-agent", "unknown-agent"];
const LEGACY = ["real", "synthetic", "test", "free-tier"]; // provenance-wording: stored-value
const KNOWN = new Set([...CANONICAL, ...LEGACY]);

/** Public surfaces that turn stored rows into a count or a chart. Adding one here is a promise to check it. */
const AGGREGATES = [
  "apps/console/src/lib/metrics.ts",
  "apps/console/src/app/api/settled/route.ts",
  "apps/console/src/components/SettledStrip.tsx",
  "apps/console/src/app/api/charts/route.ts",
  "apps/console/src/app/console/page.tsx",
  "apps/console/src/app/lab/page.tsx",
  "apps/console/src/components/EventFeed.tsx",
  "apps/console/src/components/VolumeChart.tsx",
  "apps/console/src/components/ChartStrip.tsx",
  "apps/console/src/components/LiveFeed.tsx",
  "apps/console/src/components/ChannelAttributionPanel.tsx",
  "apps/console/src/lib/channel-counts.ts",
  "apps/console/src/lib/refusals.ts",
  "apps/console/src/components/RefusalsView.tsx",
];

function read(relative) {
  return readFileSync(join(ROOT, relative), "utf8");
}

function quoted(block) {
  return [...block.matchAll(/"([^"]+)"/g)].map((match) => match[1]);
}

function compareSets(label, actual, expected) {
  const missing = expected.filter((value) => !actual.includes(value));
  const extra = actual.filter((value) => !expected.includes(value));
  if (missing.length > 0 || extra.length > 0) {
    problems.push(`${label}: expected [${expected.join(", ")}], found [${actual.join(", ")}]`);
  }
}

const consoleProvenance = read("apps/console/src/lib/provenance.ts");
const hostedTelemetry = read("apps/hosted/src/telemetry.ts");

const labelBlock = /PROVENANCE_LABELS\s*=\s*\[([\s\S]*?)\]\s*as const/.exec(consoleProvenance);
if (!labelBlock) problems.push("apps/console/src/lib/provenance.ts: PROVENANCE_LABELS not found");
else compareSets("console PROVENANCE_LABELS", quoted(labelBlock[1]), CANONICAL);

const sourceType = /export type TelemetrySource\s*=\s*([^;]+);/.exec(hostedTelemetry);
if (!sourceType) problems.push("apps/hosted/src/telemetry.ts: TelemetrySource not found");
else compareSets("hosted TelemetrySource", quoted(sourceType[1]), CANONICAL);

function aliases(source, where) {
  const block = /LEGACY_SOURCE_ALIAS[^=]*=\s*\{([\s\S]*?)\};/.exec(source);
  if (!block) {
    problems.push(`${where}: LEGACY_SOURCE_ALIAS not found`);
    return null;
  }
  const map = {};
  for (const match of block[1].matchAll(/"([^"]+)"\s*:\s*"([^"]+)"/g)) map[match[1]] = match[2];
  const keys = Object.keys(map).sort();
  compareSets(`${where} legacy aliases`, keys, [...LEGACY].sort());
  for (const [legacy, canonical] of Object.entries(map)) {
    if (!CANONICAL.includes(canonical)) {
      problems.push(`${where}: legacy "${legacy}" maps to "${canonical}", which is not a current label`);
    }
  }
  return map;
}

const consoleAliases = aliases(consoleProvenance, "apps/console/src/lib/provenance.ts");
const hostedAliases = aliases(hostedTelemetry, "apps/hosted/src/telemetry.ts");
if (consoleAliases && hostedAliases) {
  for (const key of LEGACY) {
    if (consoleAliases[key] !== hostedAliases[key]) {
      problems.push(
        `the two legacy maps disagree on "${key}": console ${consoleAliases[key]}, hosted ${hostedAliases[key]}`,
      );
    }
  }
}

/** Every source value a public aggregate compares against, filters by, or uses as an object key. */
function sourceLiterals(source) {
  const values = new Set();
  for (const match of source.matchAll(/source\s*(?:===?|!==?)\s*"([^"]+)"/g)) values.add(match[1]);
  for (const match of source.matchAll(/source\s*:\s*"([^"]+)"/g)) values.add(match[1]);
  for (const match of source.matchAll(/source=eq\.([a-z-]+)/g)) values.add(match[1]);
  for (const match of source.matchAll(/source=in\.\(([^)]+)\)/g)) {
    for (const value of match[1].split(",")) values.add(value.trim());
  }
  // `LiveFeed`'s label map is an object keyed by the stored source value.
  for (const match of source.matchAll(/^\s*"?([a-z][a-z-]*)"?:\s*\{\s*label:/gm)) values.add(match[1]);
  return [...values];
}

let literalCount = 0;
for (const relative of AGGREGATES) {
  if (!existsSync(join(ROOT, relative))) {
    problems.push(`${relative}: named as a public aggregate but the file does not exist`);
    continue;
  }
  for (const value of sourceLiterals(read(relative))) {
    literalCount += 1;
    if (!KNOWN.has(value)) {
      problems.push(
        `${relative}: counts source "${value}", which is not in the vocabulary (${CANONICAL.join(" | ")}) or its legacy set (${LEGACY.join(" | ")})`,
      );
    }
  }
}

if (problems.length > 0) {
  console.error("provenance-table: FAILED");
  for (const problem of problems) console.error(`  ${problem}`);
  console.error("  fix the vocabulary at its source, or map the new value in both read paths");
  process.exit(1);
}

console.log(
  `provenance-table: ${FILES.length} rows match size and sha256; ` +
    `${literalCount} source literal(s) across ${AGGREGATES.length} public aggregate(s) are all named`,
);
