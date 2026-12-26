#!/usr/bin/env node
/**
 * Guard the shared-seller-row / overlap label (#1949, R807 read 2026-12-24).
 *
 * The 6 senders paying both the shared `0x480cd4` and `0x3574` are all listed x402scan buyers and
 * multi-seller buyers (unique_sellers 24–352); only 27 of their 15,912 transfers go to the shared
 * address. The 46 listed buyers send 188 of 18,262 to it and 84% to 765 other x402scan seller
 * rows. x402scan's seller rows are address-only (no host/name field: 0x480cd4 = 24 tx / 10 buyers;
 * 0x3574 = 5 tx / 4 buyers). The overlap is not the shared payee's demand.
 *
 *   node scripts/check-shared-payee-overlap.mjs
 *   node scripts/check-shared-payee-overlap.mjs --self-test
 *   node scripts/check-shared-payee-overlap.mjs --json
 *
 * Fails when:
 *   - the dated record lost its R807 provenance, read date or a quoted figure, or its parts disagree;
 *   - a shared-payee / overlap note or page implies x402scan names moonbeam or bitrefill as the
 *     seller for these rows;
 *   - a note or page states the overlap as the shared payee's demand, or calls the 6 senders
 *     moonbeam's or bitrefill's customers;
 *   - the required label (6 multi-seller buyers, unique_sellers 24–352, 27 of 15,912, the 46 listed
 *     buyers 188 of 18,262 and 84% to 765 rows, the address-only seller rows) is missing from the
 *     record or the attribution note, or the callout/panel is not wired into its surfaces.
 *
 * Exit 0 green · 1 a violation · 2 cannot read the record/surfaces.
 */
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const RECORD = "apps/console/src/lib/shared-payee-overlap.generated.json";
const NOTE = "docs/research/r807-overlap-senders-2026-12-24.md";
const REQUIRED_FILES = [
  "apps/console/src/lib/shared-payee-overlap.ts",
  "apps/console/src/components/board-site/SharedSellerOverlapCallout.tsx",
  "apps/console/src/components/SharedSellerOverlapPanel.tsx",
  "apps/console/src/components/SharedPayeeAttributionPanel.tsx",
  "apps/console/src/components/board-site/PayerOverlapTop8.tsx",
  "apps/console/src/app/market/payees/page.tsx",
];
const WIRED = [
  ["apps/console/src/components/board-site/PayerOverlapTop8.tsx", "SharedSellerOverlapCallout"],
  ["apps/console/src/app/market/payees/page.tsx", "SharedSellerOverlapPanel"],
  ["apps/console/src/components/board-site/SharedSellerOverlapCallout.tsx", "data-shared-seller-overlap"],
  ["apps/console/src/components/SharedSellerOverlapPanel.tsx", "data-shared-seller-overlap"],
];

const COUNT_REQUIREMENTS = [
  [/6 overlapping senders/i, "names the 6 overlapping senders"],
  [/multi-seller x402scan buyers/i, "calls them multi-seller x402scan buyers"],
  [/unique_sellers 24–352/i, "cites unique_sellers 24–352"],
  [/27 of their 15,912 transfers/i, "cites 27 of 15,912 transfers"],
  [/46 listed buyers/i, "cites the 46 listed buyers"],
  [/188 to the shared address/i, "cites 188 to the shared address"],
  [/18,262 transfers/i, "cites 18,262 transfers"],
  [/84%/i, "cites 84%"],
  [/765 other x402scan seller rows/i, "cites 765 other seller rows"],
  [/address-only/i, "says the seller rows are address-only"],
  [/0x480cd4 = 24 tx · 10 buyers/i, "cites 0x480cd4 = 24 tx / 10 buyers"],
  [/0x3574 = 5 tx · 4 buyers/i, "cites 0x3574 = 5 tx / 4 buyers"],
  [/x402scan names neither moonbeam nor bitrefill/i, "says x402scan names neither host"],
  [/not the shared payee's demand/i, "says the overlap is not the shared payee's demand"],
  [/not moonbeam or bitrefill customers/i, "says the 6 are not either host's customers"],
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

const NEGATED = /\b(?:does not|doesn't|do not|don't|did not|not|never|neither|nor|no host|no name|names no|name no|address-only|address only|without naming|no seller|no payee)\b/i;

const NAMING_VERB =
  "(?:names?|named|lists?|listed|labels?|labelled|labeled|credits?|credited|attributes?|attributed|shows?|displayed?|identifies?|calls?)";

const AFFIRMATIVE_HOST_PATTERNS = [
  /* "x402scan names moonbeam as the seller", "x402scan's seller row lists bitrefill" */
  new RegExp(
    `x402scan\\b[^.;]{0,40}\\b${NAMING_VERB}\\b(?!\\s+(?:neither|no|not|none)\\b)[^.;]{0,60}\\b(?:moonbeam|bitrefill)\\b`,
    "i",
  ),
  /* "the x402scan seller row for 0x3574 is bitrefill" */
  /\bx402scan\b[^.;]{0,40}\b(?:seller|host|payee|row)\b[^.;]{0,40}\b(?:is|are|=|:)\s*(?:moonbeam|bitrefill)\b/i,
  /* "bitrefill is the x402scan seller" */
  /\b(?:moonbeam|bitrefill)\b[^.;]{0,30}\b(?:is|are|as)\b[^.;]{0,20}\b(?:the\s+)?x402scan\s+(?:seller|host|payee|row)\b/i,
];

const DEMAND_PATTERNS = [
  /* "the overlap is the shared payee's demand", "the overlap proves shared demand" */
  /\boverlap\b[^.;]{0,80}\b(?:is|are|equals?|represents?|proves?|shows?|demonstrates?|means?)\b[^.;]{0,60}\bdemand\b/i,
  /* "the 6 senders are the shared payee's demand" */
  /\b(?:6|six)\b[^.;]{0,60}\b(?:shared[- ]payee'?s?|shared address'?s?|shared)\b[^.;]{0,30}\bdemand\b/i,
];

const CUSTOMER_PATTERNS = [
  /* "the 6 senders are moonbeam or bitrefill customers" */
  /\b(?:6|six)\b[^.;]{0,40}\b(?:moonbeam|bitrefill)\b(?:\s*(?:or|and|,|\/)\s*(?:moonbeam|bitrefill)\b)?\s+(?:customers?|buyers?|clients?)\b/i,
  /* "the 6 senders are customers of moonbeam" */
  /\b(?:6|six)\b[^.;]{0,60}\b(?:customers?|buyers?|clients?)\s+(?:of|for)\s+(?:moonbeam|bitrefill)\b/i,
];

/**
 * The copy this check exists to refuse. A sentence that says x402scan names neither host, or that
 * the overlap is not demand, is the required label, not a violation. Pure over text so the
 * self-test can feed it bad copy without touching a file.
 */
export function forbiddenClaims(raw, label = "surface") {
  const problems = [];
  const sentences = plainText(raw)
    .split(/(?<=[.!?])\s+|\n+/)
    .map((sentence) => sentence.replace(/\s+/g, " ").trim())
    .filter(Boolean);
  const hedged = /\b(?:no evidence|not evidence|isn't evidence|is not evidence|cannot show|does not show|not a demand signal)\b/i;
  for (const sentence of sentences) {
    const mentionsScan = /x402scan/i.test(sentence);
    const namesHost = /\b(?:moonbeam|bitrefill)\b/i.test(sentence);
    if (namesHost && mentionsScan) {
      for (const pattern of AFFIRMATIVE_HOST_PATTERNS) {
        const match = sentence.match(pattern);
        if (match && !NEGATED.test(match[0])) {
          problems.push(
            `${label}: implies x402scan names a host for these rows — "${sentence.slice(0, 180)}"`,
          );
          break;
        }
      }
    }
    if (!hedged.test(sentence)) {
      for (const pattern of DEMAND_PATTERNS) {
        const match = sentence.match(pattern);
        if (match && !NEGATED.test(match[0])) {
          problems.push(
            `${label}: states the overlap as the shared payee's demand — "${sentence.slice(0, 180)}"`,
          );
          break;
        }
      }
    }
    for (const pattern of CUSTOMER_PATTERNS) {
      const match = sentence.match(pattern);
      if (match && !NEGATED.test(match[0])) {
        problems.push(
          `${label}: calls the 6 senders moonbeam's or bitrefill's customers — "${sentence.slice(0, 180)}"`,
        );
        break;
      }
    }
  }
  return problems;
}

/** The record must carry the R807 figures and the labels must carry the required statements. */
export function recordProblems(record) {
  const problems = [];
  const fail = (problem) => problems.push(`record: ${problem}`);
  const at = (object, path) => path.split(".").reduce((value, key) => value?.[key], object);

  if (record?.schema !== "paystage-shared-payee-overlap/v1") fail(`schema is ${JSON.stringify(record?.schema)}`);
  if (record?.row !== 1949) fail(`row is ${JSON.stringify(record?.row)}`);
  if (record?.subject !== "R807") fail(`subject is ${JSON.stringify(record?.subject)}`);
  if (record?.measured_on !== "2026-12-24") fail(`measured_on is ${JSON.stringify(record?.measured_on)}, expected 2026-12-24`);
  if (record?.source?.read_on !== "2026-12-24") fail("source.read_on is not 2026-12-24");
  if (!/r807-overlap-senders-2026-12-24\.json/.test(record?.source?.file ?? "")) fail("source.file is not the R807 capture");
  if (!/^[0-9a-f]{64}$/.test(record?.source?.sha256 ?? "")) fail("source.sha256 is not a 64-hex digest");
  if (!Array.isArray(record?.overlap_six?.unique_sellers) || record.overlap_six.unique_sellers.length !== 6) {
    fail("overlap_six.unique_sellers is not six values");
  }
  const wanted = [
    ["overlap_six.senders", 6],
    ["overlap_six.transfers_7d", 15912],
    ["overlap_six.distinct_payees", 1374],
    ["overlap_six.to_shared", 27],
    ["overlap_six.to_own", 11],
    ["overlap_six.x402scan_seller_payees", 744],
    ["overlap_six.transfers_to_sellers", 13423],
    ["forty_six.listed_buyers", 46],
    ["forty_six.transfers_7d", 18262],
    ["forty_six.distinct_payees", 1436],
    ["forty_six.to_shared", 188],
    ["forty_six.to_own", 11],
    ["forty_six.x402scan_seller_payees", 765],
    ["forty_six.transfers_to_sellers", 15357],
  ];
  for (const [path, value] of wanted) {
    if (at(record, path) !== value) fail(`${path} is ${JSON.stringify(at(record, path))}, expected ${value}`);
  }
  if (record?.overlap_six?.all_listed_x402scan_buyers !== true) fail("overlap_six.all_listed_x402scan_buyers is not true");
  if (record?.x402scan_seller_rows?.address_only !== true) fail("x402scan_seller_rows.address_only is not true");
  if (record?.x402scan_seller_rows?.host_name_field !== false) fail("x402scan_seller_rows.host_name_field is not false");
  const rows = record?.x402scan_seller_rows?.rows ?? [];
  const shared = rows.find((row) => row.short === "0x480cd4");
  const own = rows.find((row) => row.short === "0x3574");
  if (!shared) fail("x402scan_seller_rows has no 0x480cd4 row");
  else {
    if (shared.tx_count !== 24 || shared.unique_buyers !== 10 || shared.total_amount_usd !== 23.662) {
      fail("x402scan_seller_rows 0x480cd4 is not 24 tx / 10 buyers / $23.662");
    }
  }
  if (!own) fail("x402scan_seller_rows has no 0x3574 row");
  else {
    if (own.tx_count !== 5 || own.unique_buyers !== 4 || own.total_amount_usd !== 0.007028) {
      fail("x402scan_seller_rows 0x3574 is not 5 tx / 4 buyers / $0.007028");
    }
  }
  const labels = record?.labels ?? {};
  const allLabels = Object.values(labels).join(" ");
  for (const [pattern, description] of COUNT_REQUIREMENTS) {
    if (!pattern.test(allLabels)) fail(`labels ${description}`);
  }
  return problems;
}

function walk(dir, out = []) {
  if (!existsSync(dir)) return out;
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) walk(full, out);
    else if (/\.(?:tsx?|md)$/.test(entry)) out.push(full);
  }
  return out;
}

/** Files that carry shared-payee or overlap copy: the explicit surfaces plus discovery. */
export function discoverSurfaces(root = ROOT) {
  const files = new Set(REQUIRED_FILES.map((file) => join(root, file)));
  for (const full of [
    ...walk(join(root, "apps/console/src/components")),
    ...walk(join(root, "apps/console/src/app")),
  ]) {
    const source = readFileSync(full, "utf8");
    if (/data-shared-payee|data-payer-overlap|data-shared-seller-overlap|shared payee|shared-payee|0x480cd4/.test(source)) {
      files.add(full);
    }
  }
  files.add(join(root, "docs/research/r807-overlap-senders-2026-12-24.md"));
  files.add(join(root, "apps/console/src/lib/shared-payee-attribution.ts"));
  return [...files].filter((file) => existsSync(file));
}

export function evaluate({ record, surfaces, root = ROOT }) {
  const problems = [];
  problems.push(...recordProblems(record));
  problems.push(...forbiddenClaims(Object.values(record?.labels ?? {}).join(" "), RECORD));
  for (const file of REQUIRED_FILES.concat([NOTE])) {
    if (!existsSync(join(root, file))) problems.push(`surface missing: ${file}`);
  }
  for (const [file, needle] of WIRED) {
    const full = join(root, file);
    if (!existsSync(full)) continue;
    if (!readFileSync(full, "utf8").includes(needle)) problems.push(`${file} does not reference ${needle}`);
  }
  for (const [file, raw] of Object.entries(surfaces)) {
    problems.push(...forbiddenClaims(raw, file));
  }
  const noteText = String(surfaces[NOTE] ?? "").replace(/[`*]+/g, "").replace(/\s+/g, " ");
  for (const [pattern, description] of COUNT_REQUIREMENTS) {
    if (!pattern.test(noteText)) problems.push(`docs note ${description}`);
  }
  return problems;
}

export function loadWorkspace(root = ROOT) {
  const record = JSON.parse(readFileSync(join(root, RECORD), "utf8"));
  const surfaces = {};
  for (const full of discoverSurfaces(root)) {
    const raw = readFileSync(full, "utf8");
    if (full.endsWith(".json")) surfaces[relative(root, full)] = Object.values(JSON.parse(raw).labels ?? {}).join(" ");
    else surfaces[relative(root, full)] = raw;
  }
  surfaces[RECORD] = Object.values(record.labels ?? {}).join(" ");
  return { record, surfaces };
}

export function selfTest() {
  const clean = [
    "The overlap is not the shared payee's demand — the 6 senders paying both payees are multi-seller x402scan buyers (unique_sellers 24–352), and only 27 of their 15,912 transfers go to the shared address.",
    "x402scan seller rows are address-only — keyed by recipient address with no host/name field. x402scan names neither moonbeam nor bitrefill for these rows.",
    "The 6 are general multi-seller buyers, not moonbeam or bitrefill customers.",
    "The host grouping on the shared payee is our host sweep, not x402scan.",
  ];
  for (const sentence of clean) {
    const problems = forbiddenClaims(sentence, "clean fixture");
    if (problems.length > 0) throw new Error(`self-test: clean copy failed — ${problems.join("; ")}`);
  }

  const bad = [
    ["x402scan names moonbeam as the seller for 0x480cd4.", /x402scan names a host/i],
    ["The x402scan seller row for 0x3574 is bitrefill.", /x402scan names a host/i],
    ["x402scan lists the shared seller as moonbeam.", /x402scan names a host/i],
    ["The overlap is the shared payee's demand.", /overlap as the shared payee's demand/i],
    ["The overlap proves shared demand.", /overlap as the shared payee's demand/i],
    ["The 6 senders are the shared payee's demand.", /overlap as the shared payee's demand/i],
    ["The 6 senders are moonbeam or bitrefill customers.", /the 6 senders moonbeam's or bitrefill's customers/i],
  ];
  for (const [sentence, expected] of bad) {
    const problems = forbiddenClaims(sentence, "bad fixture");
    if (!problems.some((problem) => expected.test(problem))) {
      throw new Error(`self-test: bad copy passed — "${sentence}" got ${JSON.stringify(problems)}`);
    }
  }

  const record = JSON.parse(readFileSync(join(ROOT, RECORD), "utf8"));
  const recordProblemsFound = recordProblems(record);
  if (recordProblemsFound.length > 0) {
    throw new Error(`self-test: committed record failed — ${recordProblemsFound.join("; ")}`);
  }
  const labelProblems = forbiddenClaims(Object.values(record.labels ?? {}).join(" "), "record labels");
  if (labelProblems.length > 0) throw new Error(`self-test: record labels failed — ${labelProblems.join("; ")}`);

  return "clean label passes; x402scan-names-host, overlap-is-demand and 6-are-host-customers fixtures fail; the committed record is consistent";
}

async function main() {
  const argv = process.argv.slice(2);
  if (argv.includes("--help") || argv.includes("-h")) {
    console.log("usage: check-shared-payee-overlap.mjs [--json] [--self-test]\n\nExit 0 the shared-seller-row label is sourced and consistent · 1 a problem · 2 cannot read.");
    return 0;
  }
  if (argv.includes("--self-test")) {
    try {
      console.log(`check-shared-payee-overlap: self-test passed — ${selfTest()}`);
      return 0;
    } catch (error) {
      console.error(`check-shared-payee-overlap: ${error.message}`);
      return 1;
    }
  }
  let loaded;
  try {
    loaded = loadWorkspace();
  } catch (error) {
    console.error(`check-shared-payee-overlap: cannot read — ${error.message}`);
    return 2;
  }
  const problems = evaluate(loaded);
  if (argv.includes("--json")) {
    console.log(JSON.stringify({ ok: problems.length === 0, problems }, null, 2));
  } else {
    if (problems.length > 0) console.error("shared-payee-overlap: the shared-seller-row label is wrong or missing");
    for (const problem of problems) console.error(`  - ${problem}`);
    if (problems.length === 0) {
      console.log(
        `shared-payee-overlap: ok — ${RECORD} (read ${loaded.record.measured_on}) carries R807; ` +
          `${loaded.record.overlap_six.senders} multi-seller buyers, ${loaded.record.overlap_six.unique_sellers_min}–${loaded.record.overlap_six.unique_sellers_max} sellers, ` +
          `${loaded.record.overlap_six.to_shared} of ${loaded.record.overlap_six.transfers_7d}; seller rows address-only; overlap is not the shared payee's demand`,
      );
    }
  }
  return problems.length === 0 ? 0 : 1;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().then((code) => process.exit(code));
}
