#!/usr/bin/env node
/**
 * #704 — match a neutral 1,000-name sample against Oklahoma's owner-level unclaimed-property CSV.
 *
 * The row asks one number: of 1,000 names drawn independently of the file, how many appear in the file, with its
 * denominator, a 95% interval and amount bands. This script streams the ~472 MB source once, hashes it while reading,
 * and writes the counts and the per-name rows that produce them. **The published rate is a division of two integers in
 * this output**; the page and the guard re-derive it from those integers rather than trusting a stored percentage.
 *
 * Match key, exactly as the row specifies: **last name + given-name initial**. The file's `OwnerName` is surname-first
 * (" LAMBRIGHT A C"), so the first whitespace token is the surname and the first character of the second token is the
 * given-name initial. Where the file carries a usable `OwnerCity`, rows are also counted in a city-qualified subset;
 * where the file carries a full given name, an exact-given-name sensitivity is counted too.
 *
 * Entity names are skipped rather than allowed to produce a hit: a business called "WILLIAMS ENERGY CORP" is not a
 * person called Williams, and counting it would inflate the rate. The skip is a small, named list of legal suffixes.
 *
 *   node scripts/r704-match.mjs \
 *     --csv /tmp/r704/RegularFinderFile_20261029.csv \
 *     --names data/r704/neutral-names.json \
 *     --out data/r704/ok-match.json
 *
 * Exit 0 written · 2 a source is unreadable or the sample is not 1,000 names.
 */
import { createHash } from "node:crypto";
import { createReadStream, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const argv = process.argv.slice(2);
const arg = (name, dflt) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && argv[i + 1] ? argv[i + 1] : dflt;
};

const CSV = resolve(arg("csv", "/tmp/r704/RegularFinderFile_20261029.csv"));
const NAMES = resolve(arg("names", resolve(ROOT, "data/r704/neutral-names.json")));
const OUT = resolve(arg("out", resolve(ROOT, "data/r704/ok-match.json")));

const fail = (code, message) => {
  console.error(`r704-match: ${message}`);
  process.exit(code);
};

for (const file of [CSV, NAMES]) if (!existsSync(file)) fail(2, `cannot read ${file}`);

let sample;
try {
  sample = JSON.parse(readFileSync(NAMES, "utf8"));
} catch (error) {
  fail(2, `${NAMES} is not JSON — ${error instanceof Error ? error.message : error}`);
}
if (!Array.isArray(sample.names) || sample.names.length !== 1000) {
  fail(2, `${NAMES} must carry exactly 1,000 names; it carries ${sample.names?.length}`);
}

/** Fields we need from each CSV record, and their positions in the 25-column header. */
const FIELDS = { ownerName: 3, ownerCity: 7, remainingCash: 10 };

/** Names that identify a business, trust or estate. A row carrying one is not a person for this measurement. */
const ENTITY_TOKENS = new Set([
  "LLC", "L.L.C.", "INC", "INC.", "CORP", "CORP.", "CORPORATION", "CO", "CO.", "COMPANY", "LTD", "LTD.", "LP", "L.L.P.",
  "LLP", "PLLC", "TRUST", "TRUSTEE", "ESTATE", "DBA", "ETAL", "ASSN", "ASSOCIATION", "HOLDINGS", "PROPERTIES",
  "MINERALS", "ROYALTIES", "FUND", "PARTNERSHIP", "ENTERPRISES", "INDUSTRIES", "SERVICES", "GROUP", "ENERGY", "OIL",
  "GAS", "PIPE", "PIPELINE", "DRILLING", "OPERATING", "OPERATIONS", "REALTY", "DEVELOPMENT", "CONSTRUCTION",
  "TRUCKING", "FARMS", "RANCH", "CATTLE", "ROYALTY",
]);

/**
 * Extract only the fields we need from one RFC-4180 record. The parser handles commas inside quotes and doubled quotes,
 * because `OwnerName` and the address fields contain both.
 *
 * **24 of the 2,000,784 records carry a stray quote in an address field, so their quote parity breaks after
 * `OwnerName`.** The file is the state's, not ours, and it is not edited. Those records are still counted and their
 * `OwnerName` is still matched — the fields before the defect are intact — but their city and amount are reported as
 * unknown rather than guessed, and the record count says how many there were.
 */
function pickFields(line) {
  const wanted = [];
  let field = "";
  let index = 0;
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"') {
        if (line[i + 1] === '"') { field += '"'; i++; }
        else inQuotes = false;
      } else field += ch;
    } else if (ch === '"') inQuotes = true;
    else if (ch === ",") {
      wanted[index] = field;
      field = "";
      index++;
    } else field += ch;
  }
  wanted[index] = field;
  return { fields: wanted, complete: wanted.length > FIELDS.remainingCash };
}

/** A person row: `SURNAME GIVEN...`; the surname is token 0 and the given-name initial is the first letter of token 1. */
function personKey(ownerName, map) {
  let name = ownerName.replace(/\s+/g, " ").trim().toUpperCase();
  if (!name) return null;
  // Joint owners: "SMITH JOHN & MARY" — the first named owner is still a person.
  const amp = name.indexOf("&");
  if (amp > 0) name = name.slice(0, amp).trim();
  const tokens = name.split(" ").filter(Boolean);
  if (tokens.length < 2) return null;
  if (tokens.some((token) => ENTITY_TOKENS.has(token))) return null;
  const surname = tokens[0].replace(/[^A-Z' -]/g, "");
  const given = tokens[1].replace(/[^A-Z' -]/g, "");
  if (!surname || !given) return null;
  const key = `${surname}|${given[0]}`;
  const hit = map.nameKey.get(key);
  if (hit === undefined) return null;
  return {
    index: hit,
    fullGiven: given.length > 1 ? map.fullGiven.get(`${surname}|${given}`) : undefined,
  };
}

const usableCity = (city) => {
  const value = (city ?? "").trim().toUpperCase();
  return value && value !== "UNKNOWN" && value !== "UNK" && value !== "N/A" && value !== "NONE" ? value : null;
};

const indexByNameKey = new Map();
const indexByFullGiven = new Map();
sample.names.forEach((name, i) => {
  indexByNameKey.set(`${name.surname}|${name.initial}`, i);
  indexByFullGiven.set(`${name.surname}|${name.given}`, i);
});

const results = sample.names.map((name) => ({
  surname: name.surname,
  given: name.given,
  initial: name.initial,
  matchedRows: 0,
  cityQualifiedRows: 0,
  exactGivenRows: 0,
  fullGivenRows: 0,
  totalRemainingCashUsd: 0,
  maxRemainingCashUsd: 0,
  cities: new Set(),
}));

const hash = createHash("sha256");
let carry = "";
let lineNo = 0;
let dataRows = 0;
let malformedRows = 0;
let columns = 0;
let header = null;

/** Apply one parsed record to the name index. `complete` is false for the 24 records with a stray quote. */
function account(line) {
  const { fields, complete } = pickFields(line);
  dataRows++;
  if (!complete) malformedRows++;
  const match = personKey(fields[FIELDS.ownerName] ?? "", { nameKey: indexByNameKey, fullGiven: indexByFullGiven });
  if (!match) return;
  const row = results[match.index];
  const givenToken = (fields[FIELDS.ownerName] ?? "").trim().toUpperCase().split(/\s+/)[1] ?? "";
  if (givenToken.length > 1) row.fullGivenRows++;
  const amount = complete ? Number.parseFloat(fields[FIELDS.remainingCash] ?? "0") : Number.NaN;
  const cash = Number.isFinite(amount) ? amount : 0;
  row.matchedRows++;
  row.totalRemainingCashUsd += cash;
  if (cash > row.maxRemainingCashUsd) row.maxRemainingCashUsd = cash;
  const city = complete ? usableCity(fields[FIELDS.ownerCity]) : null;
  if (city) {
    row.cityQualifiedRows++;
    row.cities.add(city);
  }
  if (match.fullGiven !== undefined && match.fullGiven === match.index) row.exactGivenRows++;
}

const stream = createReadStream(CSV, { highWaterMark: 8 * 1024 * 1024 });
for await (const chunk of stream) {
  hash.update(chunk);
  carry += chunk.toString("utf8");
  let nl;
  while ((nl = carry.indexOf("\n")) >= 0) {
    let line = carry.slice(0, nl);
    carry = carry.slice(nl + 1);
    if (line.endsWith("\r")) line = line.slice(0, -1);
    lineNo++;
    if (lineNo === 1) {
      header = line.replace(/^\uFEFF/, "").split(",");
      columns = header.length;
      if (header[FIELDS.ownerName] !== "OwnerName" || header[FIELDS.ownerCity] !== "OwnerCity" || header[FIELDS.remainingCash] !== "RemainingCash") {
        fail(2, `unexpected header: ${header.join(",")}`);
      }
      continue;
    }
    if (!line) continue;
    account(line);
  }
}
if (carry.trim()) account(carry);

/** Wilson score interval for a binomial proportion, the interval a reader can re-derive without a stats package. */
function wilson95(hits, n, z = 1.96) {
  if (!Number.isInteger(n) || n <= 0) throw new Error("wilson95: zero denominator — a rate over no names is not 0%, it is undefined");
  const p = hits / n;
  const denominator = 1 + (z * z) / n;
  const centre = (p + (z * z) / (2 * n)) / denominator;
  const half = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / denominator;
  return [Math.max(0, centre - half), Math.min(1, centre + half)];
}

const hitRow = (row) => row.matchedRows > 0;
const names = results.map((row) => ({
  surname: row.surname,
  given: row.given,
  initial: row.initial,
  matchedRows: row.matchedRows,
  cityQualifiedRows: row.cityQualifiedRows,
  exactGivenRows: row.exactGivenRows,
  fullGivenRows: row.fullGivenRows,
  totalRemainingCashUsd: Math.round(row.totalRemainingCashUsd * 100) / 100,
  maxRemainingCashUsd: Math.round(row.maxRemainingCashUsd * 100) / 100,
  cities: [...row.cities].sort(),
}));

const denominator = names.length;
const hits = names.filter(hitRow).length;
const cityQualifiedHits = names.filter((row) => row.cityQualifiedRows > 0).length;
const exactGivenHits = names.filter((row) => row.exactGivenRows > 0).length;

const bands = [
  { id: "under-50", label: "under $50", min: 0, max: 49.999, names: 0 },
  { id: "50-99", label: "$50 to $99.99", min: 50, max: 99.999, names: 0 },
  { id: "100-499", label: "$100 to $499.99", min: 100, max: 499.999, names: 0 },
  { id: "500-999", label: "$500 to $999.99", min: 500, max: 999.999, names: 0 },
  { id: "1000-plus", label: "$1,000 or more", min: 1000, max: Infinity, names: 0 },
];
for (const row of names.filter(hitRow)) {
  const band = bands.find((b) => row.maxRemainingCashUsd >= b.min && row.maxRemainingCashUsd <= b.max);
  band.names++;
}

const interval = wilson95(hits, denominator);
if (interval[0] > interval[1]) fail(2, "the computed interval is inverted");

const payload = {
  schema: "paystage-oklahoma-hit-rate/v1",
  row: 704,
  measuredAt: new Date().toISOString(),
  question: "Of 1,000 names drawn independently of Oklahoma's file, how many appear in it at least once by last name + given-name initial?",
  matchKey: {
    primary: "OwnerName first token (surname) + first character of the second token (given-name initial)",
    cityQualified: "a primary match whose row also carries a usable OwnerCity (not blank/UNKNOWN/UNK/N/A/NONE)",
    exactGiven: "a primary match where the file's second token is a full given name equal to the sampled given name",
    exclusions: "owner names carrying a legal-entity token (LLC, INC, TRUST, ESTATE, BANK, …) are not people and are skipped",
  },
  source: {
    url: "https://yourmoney.ok.gov/upd-property-records/RegularFinderFile_20261029.csv",
    linkingPage: "https://yourmoney.ok.gov/Oklahoma-Unclaimed-Property-Data-Portal",
    linkingPageEvidence:
      "the Angular route `Oklahoma-Unclaimed-Property-Data-Portal` in https://yourmoney.ok.gov/main.611d079f7d855578.js renders the `sws-data-portal` component whose template carries href=\"/upd-property-records/RegularFinderFile_20261029.csv\" (id `download-regular-master-list`), verified 2026-12-05",
    fileName: "RegularFinderFile_20261029.csv",
    bytes: statSync(CSV).size,
    sha256: hash.digest("hex"),
    dataRows,
    malformedRows,
    columns,
    columnsUsed: ["OwnerName", "OwnerCity", "RemainingCash"],
    publishedDate: "2026-10-29",
    publishedDateEvidence: "the file name carries 20261029 and the server's Last-Modified is Thu, 29 Oct 2026 14:15:18 GMT",
    fetchedAt: "2026-12-05T07:55Z",
    http: { status: 200, contentType: "binary/octet-stream", server: "AmazonS3 through CloudFront", lastModified: "Thu, 29 Oct 2026 14:15:18 GMT" },
  },
  sample: {
    file: "data/r704/neutral-names.json",
    seed: sample.seed,
    n: denominator,
    derivation: sample.derivation,
    sources: sample.sources.map((s) => ({ kind: s.kind, url: s.url, sha256: s.sha256 })),
  },
  counts: {
    denominator,
    hits,
    misses: denominator - hits,
    cityQualifiedHits,
    exactGivenHits,
  },
  rate: hits / denominator,
  wilson95: interval,
  sensitivities: {
    cityQualified: { hits: cityQualifiedHits, rate: cityQualifiedHits / denominator, wilson95: wilson95(cityQualifiedHits, denominator) },
    exactGiven: { hits: exactGivenHits, rate: exactGivenHits / denominator, wilson95: wilson95(exactGivenHits, denominator) },
    namesWithAFileFullGiven: names.filter((row) => row.fullGivenRows > 0).length,
  },
  bands,
  bandBasis: "the largest single matched record for each hit name, not the sum across homonyms — a common surname can match dozens of unrelated records, and summing them would read as one person's property",
  matchedRows: {
    total: names.reduce((sum, row) => sum + row.matchedRows, 0),
    medianPerHitName: (() => {
      const counts = names.filter(hitRow).map((row) => row.matchedRows).sort((a, b) => a - b);
      return counts.length ? counts[Math.floor(counts.length / 2)] : 0;
    })(),
    maxPerHitName: names.reduce((max, row) => Math.max(max, row.matchedRows), 0),
  },
  names,
};

mkdirSync(dirname(OUT), { recursive: true });
writeFileSync(OUT, `${JSON.stringify(payload, null, 2)}\n`);
console.log(
  `r704-match: ${dataRows.toLocaleString("en-US")} data rows · ${hits}/${denominator} names hit (${(100 * hits / denominator).toFixed(2)}%) · 95% CI ${(100 * interval[0]).toFixed(2)}–${(100 * interval[1]).toFixed(2)}% → ${OUT.replace(`${ROOT}/`, "")}`,
);
