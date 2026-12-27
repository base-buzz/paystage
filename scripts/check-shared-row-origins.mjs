#!/usr/bin/env node
/**
 * Guard the shared-row origins label (#2012, R894 read 2026-12-25).
 *
 * x402scan's seller row for `0x480cd4` is 17 tx / 9 buyers / $3.477 (24h), 279 tx / 61 buyers (7d)
 * and 1,046 tx / 115 buyers (30d); its recipient page names four origins — api.bitrefill.com,
 * next.moonbeam.network, data.taifoon.dev, search.taifoon.dev. All 9 of the 24h buyers are in the
 * 7d buyer set (9 of 9), so the 24h row adds no new buyer. One recipient address, four origins.
 *
 *   node scripts/check-shared-row-origins.mjs
 *   node scripts/check-shared-row-origins.mjs --self-test
 *   node scripts/check-shared-row-origins.mjs --json
 *
 * Fails when:
 *   - the dated record lost its R894 provenance, read date, the four origins, the 24h/7d/30d
 *     buyer windows or the 9/9 overlap, or its parts disagree;
 *   - the label names one host only (all four origins must be named);
 *   - a buyer count is printed without its window (a bare "9 buyers" with no 24h/7d/30d beside it);
 *   - a label says the 24h buyers are new buyers;
 *   - a buyer or tx count disagrees with the record, or an N/N overlap disagrees with 9/9;
 *   - the origins panel or the payee-cluster label fix is not wired into `/market/payees`.
 *
 * Exit 0 green · 1 a violation · 2 cannot read the record/surfaces.
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const RECORD = "apps/console/src/lib/shared-payee-origins.generated.json";
const ORIGIN_LIB = "apps/console/src/lib/shared-payee-origins.ts";
const PANEL = "apps/console/src/components/SharedPayeeOriginsPanel.tsx";
const PAGE = "apps/console/src/app/market/payees/page.tsx";
const CLUSTERS = "apps/console/src/lib/payee-clusters.ts";
const RANKINGS = "apps/console/src/lib/market-rankings.ts";
const REQUIRED_FILES = [RECORD, ORIGIN_LIB, PANEL, PAGE, CLUSTERS, RANKINGS];

const WANTED_HOSTS = ["api.bitrefill.com", "next.moonbeam.network", "data.taifoon.dev", "search.taifoon.dev"];
const WANTED_WINDOWS = {
  "24h": { tx: 17, buyers: 9, usd: 3.477 },
  "7d": { tx: 279, buyers: 61, usd: 599.188 },
  "30d": { tx: 1046, buyers: 115, usd: 1744.079 },
};
const WANTED_OVERLAP = { "24hBuyersIn7d": 9, of: 9 };

const WIRED = [
  [PAGE, "SharedPayeeOriginsPanel"],
  [PAGE, "clusterLabel"],
  [PANEL, "data-shared-payee-origins"],
  [PANEL, "assertSharedPayeeOriginsTraceable"],
  [PANEL, "record.origins.map"],
  [PANEL, "labels.origins"],
  [PANEL, "labels.buyers"],
  [PANEL, "labels.windows"],
  [PANEL, "labels.overlap"],
  [PANEL, "data-shared-payee-origins-different-definition"],
  [ORIGIN_LIB, "sharedRowClusterLabel"],
  [CLUSTERS, "sharedRowClusterLabel"],
  [CLUSTERS, "clusterHasSharedRow"],
  [RANKINGS, "clusterLabel"],
];

const LABEL_REQUIREMENTS = [
  ["headline", /four origins/i, "names four origins"],
  ["origins", /four origins/i, "names four origins"],
  ["origins", /not one host/i, "says it is not one host"],
  ["buyers", /listed buyers/i, "calls the 24h buyers the listed buyers"],
  ["buyers", /9\/9/, "states the 9/9 overlap"],
  ["buyers", /7d/, "names the 7d set"],
  ["buyers", /no new buyer/i, "says the row adds no new buyer"],
  ["windows", /9 buyers \(24h\)/, "puts the 24h window on the 9-buyer count"],
  ["windows", /61 buyers \(7d\)/, "puts the 7d window on the 61-buyer count"],
  ["windows", /115 buyers \(30d\)/, "puts the 30d window on the 115-buyer count"],
  ["overlap", /9 of 9/, "states 9 of 9 in the overlap label"],
  ["source", /2026-12-25/, "dates the source"],
  ["source", /R894/, "names R894"],
  ["source", /not a live walk today/i, "says the read is not a live walk today"],
  ["different_definition", /basePayers 976/, "keeps the paystage 976 count named separately"],
  ["different_definition", /reportedPayers7d 1,276/, "keeps the paystage 1,276 count named separately"],
];

const decodeEntities = (text) =>
  String(text)
    .replace(/&rsquo;|&#8217;/g, "'")
    .replace(/&lsquo;|&#8216;/g, "'")
    .replace(/&quot;|&#34;/g, '"')
    .replace(/&apos;|&#39;/g, "'")
    .replace(/&amp;|&#38;/g, "&")
    .replace(/&mdash;|&#8212;/g, "—")
    .replace(/&ndash;|&#8211;/g, "–")
    .replace(/&nbsp;|&#160;/g, " ");

/** Plain text from TSX/Markdown/JSON so a claim is read as a reader sees it. */
export function plainText(text) {
  return decodeEntities(
    String(text)
      .replace(/\/\*[\s\S]*?\*\//g, " ")
      .replace(/\{\/\*[\s\S]*?\*\/\}/g, " ")
      .replace(/(?<!:)\/\/[^\n]*/g, " ")
      .replace(/<!--[\s\S]*?-->/g, " ")
      .replace(/<[^>]+>/g, " ")
      .replace(/\*\*/g, "")
      .replace(/`/g, "")
      .replace(/[ \t]+/g, " "),
  );
}

const WINDOW = "(24h|7d|30d)";
const AFTER_WINDOW = new RegExp(`^(?:\\s*\\(${WINDOW}\\)|\\s+${WINDOW}\\b)`);
const BEFORE_WINDOW = new RegExp(`(?:${WINDOW})\\)?\\s*:?\\s*$`);
const BUYER_COUNT = /\b(\d[\d,]*)\s+(?:unique\s+)?buyers?\b/g;
const HYPHEN_BUYER_COUNT = /\b(\d[\d,]*)-buyer\b/g;
const TX_COUNT = /\b(\d[\d,]*)\s+tx\b/g;

const toNumber = (token) => Number(String(token).replace(/,/g, ""));

/** The window token immediately beside a count, or null. "Next to" means adjacent, not merely nearby. */
function windowAround(text, start, end) {
  const after = text.slice(end, end + 24);
  const before = text.slice(Math.max(0, start - 24), start);
  const right = after.match(AFTER_WINDOW);
  if (right) return right[1] ?? right[2];
  const left = before.match(BEFORE_WINDOW);
  if (left) return left[1];
  return null;
}

const NEGATED_NEW = /\b(?:no|not|never|isn't|aren't|doesn't|does not|adds? no|without)\s+(?:a\s+)?(?:new|fresh|additional|net[- ]new)\s+(?:x402scan\s+)?(?:buyers?|cohorts?|demand)\b/gi;
const NEW_BUYER_CLAIMS = [
  /\b(?:new|fresh|additional|net[- ]new)\s+(?:x402scan\s+)?(?:buyers?|cohorts?|demand)\b/i,
  /\b(?:buyers?|cohorts?)\s+(?:are|is)\s+new\b/i,
  /\b(?:adds?|add|brought|bring|brings|gained?|gains?)\s+(?:\d[\d,]*\s+)?new\s+(?:buyers?|cohorts?)\b/i,
];
const OWNER_CLAIMS = [
  /\b(?:the|this)\s+(?:shared\s+)?(?:row|payee|seller)\s+(?:is\s+)?(?:owned|operated|run)\s+by\s+(?:api\.bitrefill\.com|next\.moonbeam\.network|data\.taifoon\.dev|search\.taifoon\.dev)\b/i,
  /\b(?:api\.bitrefill\.com|next\.moonbeam\.network|data\.taifoon\.dev|search\.taifoon\.dev)\s+(?:owns|operates|runs)\s+(?:the\s+)?(?:shared\s+)?(?:row|payee)\b/i,
  /\bonly\s+(?:one\s+)?host\b/i,
  /\ba\s+single\s+host\s+(?:owns|operates|runs)\b/i,
];

/**
 * Pure label rules. Every buyer count carries the window immediately beside it; every count agrees
 * with the record; the 24h buyers are not "new"; and no single host is named as the row's owner.
 */
export function labelProblems(raw, record, label = "label") {
  const problems = [];
  const text = plainText(raw);
  const windows = record?.buyer_windows ?? WANTED_WINDOWS;
  const overlap = record?.overlap ?? WANTED_OVERLAP;

  for (const [regex, kind] of [
    [BUYER_COUNT, "buyers"],
    [HYPHEN_BUYER_COUNT, "hyphen-buyer"],
  ]) {
    for (const match of text.matchAll(regex)) {
      const count = toNumber(match[1]);
      const window = windowAround(text, match.index, match.index + match[0].length);
      if (!window) {
        problems.push(`${label}: buyer count "${match[0]}" has no window (24h/7d/30d) beside it`);
        continue;
      }
      const expected = windows?.[window]?.buyers;
      if (kind === "buyers" && expected !== undefined && count !== expected) {
        problems.push(`${label}: says ${count} buyers (${window}) but the record has ${expected} buyers (${window})`);
      }
    }
  }

  for (const match of text.matchAll(TX_COUNT)) {
    const window = windowAround(text, match.index, match.index + match[0].length);
    if (!window) continue;
    const count = toNumber(match[1]);
    const expected = windows?.[window]?.tx;
    if (expected !== undefined && count !== expected) {
      problems.push(`${label}: says ${count} tx (${window}) but the record has ${expected} tx (${window})`);
    }
  }

  for (const match of text.matchAll(/\b(\d[\d,]*)\s*\/\s*(\d[\d,]*)\b/g)) {
    if (toNumber(match[1]) !== overlap["24hBuyersIn7d"] || toNumber(match[2]) !== overlap.of) {
      problems.push(
        `${label}: overlap ratio ${match[1]}/${match[2]} disagrees with the record's ${overlap["24hBuyersIn7d"]}/${overlap.of}`,
      );
    }
  }
  for (const match of text.matchAll(/\b(\d[\d,]*)\s+of\s+(\d[\d,]*)\b/g)) {
    if (toNumber(match[1]) !== overlap["24hBuyersIn7d"] || toNumber(match[2]) !== overlap.of) {
      problems.push(
        `${label}: overlap ${match[1]} of ${match[2]} disagrees with the record's ${overlap["24hBuyersIn7d"]} of ${overlap.of}`,
      );
    }
  }

  const withoutNegations = text.replace(NEGATED_NEW, " ");
  for (const pattern of NEW_BUYER_CLAIMS) {
    const match = withoutNegations.match(pattern);
    if (match) {
      problems.push(`${label}: claims the 24h buyers are new buyers — "${match[0]}"`);
      break;
    }
  }

  for (const pattern of OWNER_CLAIMS) {
    const match = text.match(pattern);
    if (match) {
      problems.push(`${label}: names one host as the row's owner — "${match[0]}"`);
      break;
    }
  }

  return problems;
}

/** The origin labels must name all four origins, not one host. */
export function originLabelProblems(record) {
  const problems = [];
  const hosts = (record?.origins ?? []).map((origin) => origin.host);
  for (const key of ["headline", "origins"]) {
    const text = record?.labels?.[key] ?? "";
    const missing = WANTED_HOSTS.filter((host) => !hosts.includes(host) || !text.includes(host));
    if (missing.length > 0) {
      problems.push(`labels.${key} names ${WANTED_HOSTS.length - missing.length} of 4 origins; it must name ${missing.join(", ")}`);
    }
  }
  return problems;
}

/** The record must carry the R894 figures, the four origins and the 9/9 overlap. */
export function recordProblems(record) {
  const problems = [];
  const fail = (problem) => problems.push(`record: ${problem}`);
  const at = (object, path) => path.split(".").reduce((value, key) => value?.[key], object);

  if (record?.schema !== "paystage-shared-payee-origins/v1") fail(`schema is ${JSON.stringify(record?.schema)}`);
  if (record?.row !== 2012) fail(`row is ${JSON.stringify(record?.row)}`);
  if (record?.subject !== "R894") fail(`subject is ${JSON.stringify(record?.subject)}`);
  if (record?.measured_on !== "2026-12-25") fail(`measured_on is ${JSON.stringify(record?.measured_on)}, expected 2026-12-25`);
  if (!/^\d{4}-\d{2}-\d{2}T/.test(record?.captured_at ?? "")) fail("captured_at is not an ISO timestamp");
  if (record?.source?.read_on !== "2026-12-25") fail("source.read_on is not 2026-12-25");
  if (!/r894-shared-row-four-origins-2026-12-25\.json/.test(record?.source?.file ?? "")) fail("source.file is not the R894 capture");
  if (!/x402scan seller row, read 2026-12-25 \(R894\)/.test(record?.source?.statement ?? "")) {
    fail("source.statement is not 'x402scan seller row, read 2026-12-25 (R894)'");
  }
  if (!record?.source?.question) fail("source.question is empty");
  if (record?.payee !== "0x480cd46e6fade651a0437deadda53d5c8e7d846a") fail(`payee is ${JSON.stringify(record?.payee)}`);
  if (record?.short !== "0x480cd4") fail(`short is ${JSON.stringify(record?.short)}`);

  const hosts = (record?.origins ?? []).map((origin) => origin.host);
  if (hosts.length !== 4) fail(`origins has ${hosts.length} hosts, expected 4`);
  for (const host of WANTED_HOSTS) {
    if (!hosts.includes(host)) fail(`origins does not name ${host}`);
  }
  for (const origin of record?.origins ?? []) {
    if (!origin.title) fail(`origin ${origin.host} has no title`);
  }

  for (const [window, expected] of Object.entries(WANTED_WINDOWS)) {
    const actual = at(record, `buyer_windows.${window}`);
    if (!actual) {
      fail(`buyer_windows.${window} is missing`);
      continue;
    }
    if (actual.tx !== expected.tx) fail(`buyer_windows.${window}.tx is ${JSON.stringify(actual.tx)}, expected ${expected.tx}`);
    if (actual.buyers !== expected.buyers) fail(`buyer_windows.${window}.buyers is ${JSON.stringify(actual.buyers)}, expected ${expected.buyers}`);
    if (actual.usd !== expected.usd) fail(`buyer_windows.${window}.usd is ${JSON.stringify(actual.usd)}, expected ${expected.usd}`);
  }

  if (record?.overlap?.["24hBuyersIn7d"] !== 9) {
    fail(`overlap.24hBuyersIn7d is ${JSON.stringify(record?.overlap?.["24hBuyersIn7d"])}, expected 9`);
  }
  if (record?.overlap?.of !== 9) fail(`overlap.of is ${JSON.stringify(record?.overlap?.of)}, expected 9`);
  if (record?.overlap?.buyerPages200 !== 9) {
    fail(`overlap.buyerPages200 is ${JSON.stringify(record?.overlap?.buyerPages200)}, expected 9`);
  }
  if (record?.overlap?.["24hBuyersIn7d"] > record?.overlap?.of) fail("overlap.24hBuyersIn7d exceeds overlap.of");
  if (record?.overlap?.of > (record?.buyer_windows?.["7d"]?.buyers ?? 0)) fail("overlap.of exceeds the 7d buyer count");
  if (record?.facilitator !== "coinbase") fail(`facilitator is ${JSON.stringify(record?.facilitator)}, expected coinbase`);

  for (const [key, pattern, description] of LABEL_REQUIREMENTS) {
    if (!pattern.test(record?.labels?.[key] ?? "")) fail(`labels.${key} ${description}`);
  }
  return problems;
}

function walkText(root, relative) {
  const full = join(root, relative);
  return existsSync(full) ? readFileSync(full, "utf8") : null;
}

export function evaluate({ record, root = ROOT }) {
  const problems = [];
  problems.push(...recordProblems(record));
  problems.push(...originLabelProblems(record));
  for (const [key, value] of Object.entries(record?.labels ?? {})) {
    problems.push(...labelProblems(value, record, `labels.${key}`));
  }
  for (const file of REQUIRED_FILES) {
    if (!existsSync(join(root, file))) problems.push(`surface missing: ${file}`);
  }
  for (const [file, needle] of WIRED) {
    const text = walkText(root, file);
    if (text !== null && !text.includes(needle)) problems.push(`${file} does not reference ${needle}`);
  }
  return problems;
}

export function loadWorkspace(root = ROOT) {
  return { record: JSON.parse(readFileSync(join(root, RECORD), "utf8")), root };
}

export function selfTest() {
  const record = loadWorkspace().record;
  const cleanLabels = Object.values(record.labels ?? {}).join(" ");
  for (const sentence of [
    cleanLabels,
    "The 24h row's buyers are the listed buyers: 9/9 (24h buyers in the 7d set; 61 buyers (7d)) — no new buyer.",
    "Buyer counts with their windows: 9 buyers (24h), 61 buyers (7d), 115 buyers (30d); transfers: 17 tx (24h), 279 tx (7d), 1,046 tx (30d).",
  ]) {
    const problems = labelProblems(sentence, record, "clean fixture");
    if (problems.length > 0) throw new Error(`self-test: clean copy failed — ${problems.join("; ")}`);
  }

  const badBuyers = structuredClone(record);
  badBuyers.labels.buyers = "The 24h row's buyers are the listed buyers; 9 buyers are in the 7d set.";
  if (!labelProblems(badBuyers.labels.buyers, record, "bad fixture").some((problem) => /no window/i.test(problem))) {
    throw new Error("self-test: a windowless buyer count passed");
  }

  const newBuyers = structuredClone(record);
  newBuyers.labels.overlap = "The 24h row adds 10 new buyers.";
  if (!labelProblems(newBuyers.labels.overlap, record, "bad fixture").some((problem) => /new buyers/i.test(problem))) {
    throw new Error("self-test: a 10-new-buyers claim passed");
  }

  const oneHost = structuredClone(record);
  oneHost.labels.headline = "api.bitrefill.com is the origin of the shared row.";
  oneHost.labels.origins = "api.bitrefill.com is the one host that owns the shared row.";
  if (!originLabelProblems(oneHost).some((problem) => /must name/i.test(problem))) {
    throw new Error("self-test: a one-host label passed");
  }

  return "clean labels pass; a windowless buyer count, a 10-new-buyers claim and a one-host label fail; the committed record is consistent";
}

async function main() {
  const argv = process.argv.slice(2);
  if (argv.includes("--help") || argv.includes("-h")) {
    console.log(
      "usage: check-shared-row-origins.mjs [--json] [--self-test]\n\nExit 0 the four-origin label names its origins and carries each buyer count's window · 1 a problem · 2 cannot read.",
    );
    return 0;
  }
  if (argv.includes("--self-test")) {
    try {
      console.log(`check-shared-row-origins: self-test passed — ${selfTest()}`);
      return 0;
    } catch (error) {
      console.error(`check-shared-row-origins: ${error.message}`);
      return 1;
    }
  }
  let loaded;
  try {
    loaded = loadWorkspace();
  } catch (error) {
    console.error(`check-shared-row-origins: cannot read — ${error.message}`);
    return 2;
  }
  const problems = evaluate(loaded);
  if (argv.includes("--json")) {
    console.log(JSON.stringify({ ok: problems.length === 0, problems }, null, 2));
  } else {
    if (problems.length > 0) console.error("shared-row-origins: the shared-row label is wrong or missing");
    for (const problem of problems) console.error(`  - ${problem}`);
    if (problems.length === 0) {
      console.log(
        `shared-row-origins: ok — ${RECORD} (read ${loaded.record.measured_on}) names four origins ` +
          `(${WANTED_HOSTS.join(", ")}); 9 buyers (24h), 61 buyers (7d), 115 buyers (30d); ${loaded.record.overlap["24hBuyersIn7d"]}/${loaded.record.overlap.of} overlap; no new buyer`,
      );
    }
  }
  return problems.length === 0 ? 0 : 1;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().then((code) => process.exit(code));
}
