#!/usr/bin/env node
/**
 * #789 — measure the *precision* of the #704 Oklahoma name matches, so 63.8% recall stops being read as a hit rate.
 *
 * #704 asked how many neutral names the bulk file returns at least one record for: 638 of 1,000 (recall). A common
 * surname plus a given-name initial returns records for strangers, so recall alone cannot tell a reader how often a
 * returned record actually belongs to the screened person. This script samples the 638 recalled names and, for each,
 * asks a different question:
 *
 *   **does a matching record carry the sampled full given name AND a usable city AND a usable street address?**
 *
 * That pair — the full name plus the record's own `OwnerCity` / `OwnerAddress1` — is the strongest same-person evidence
 * the file itself can supply. The row called it "a second identifier that is in the file". A surname + initial with no
 * given-name match, or a record with no address, is not evidence that the owner is the person who was screened; it is
 * evidence that *someone with that surname* owns something. So the decision rule is deliberately conservative and
 * reproducible, not a per-row judgement call:
 *
 *   plausible   a matching row has given token == the sampled given name (not merely its initial),
 *               a usable `OwnerCity`, and a usable `OwnerAddress1`.
 *   not plausible  no such row exists. Either every matched row carries only initials / a different given name, or the
 *               full-name rows carry no usable city or address.
 *
 * **This is precision as a name-to-address corroboration rate, not a claim probability.** It measures whether a match
 * identifies a single addressable person, which is exactly the quantity that must not be confused with the 1–5% price
 * input. The 1–5% is a probability that a screened person owns property; this is not that.
 *
 * The sample is deterministic: hit names are ordered by `sha256("<seed>|<index>|<surname>|<given>")` and the smallest
 * `n` keys are taken, so the same `ok-match.json` and seed reproduce the same sample. The script streams the ~472 MB
 * source once, hashes it while reading, and records the hash so a different file is detectable.
 *
 *   node scripts/r789-precision.mjs \
 *     --csv /tmp/r704/RegularFinderFile_20261029.csv \
 *     --match data/r704/ok-match.json \
 *     --out data/r789/precision.json
 *
 * Exit 0 written · 2 a source is unreadable or the sample is invalid.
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
const MATCH = resolve(arg("match", resolve(ROOT, "data/r704/ok-match.json")));
const OUT = resolve(arg("out", resolve(ROOT, "data/r789/precision.json")));
const SEED = arg("seed", "r789-precision-2026-12-05");
const SAMPLE_N = Number.parseInt(arg("sample", "100"), 10);

const fail = (code, message) => {
  console.error(`r789-precision: ${message}`);
  process.exit(code);
};

for (const file of [CSV, MATCH]) if (!existsSync(file)) fail(2, `cannot read ${file}`);
if (!Number.isInteger(SAMPLE_N) || SAMPLE_N <= 0) fail(2, `sample size ${SAMPLE_N} is not a positive integer`);

let match;
try {
  match = JSON.parse(readFileSync(MATCH, "utf8"));
} catch (error) {
  fail(2, `${MATCH} is not JSON — ${error instanceof Error ? error.message : error}`);
}
if (!Array.isArray(match.names) || match.names.length !== 1000) {
  fail(2, `${MATCH} must carry the 1,000-name measurement; it carries ${match.names?.length}`);
}

const FIELDS = { ownerName: 3, address1: 4, address2: 5, address3: 6, city: 7, state: 8, zip: 9 };

const ENTITY_TOKENS = new Set([
  "LLC", "L.L.C.", "INC", "INC.", "CORP", "CORP.", "CORPORATION", "CO", "CO.", "COMPANY", "LTD", "LTD.", "LP", "L.L.P.",
  "LLP", "PLLC", "TRUST", "TRUSTEE", "ESTATE", "DBA", "ETAL", "ASSN", "ASSOCIATION", "HOLDINGS", "PROPERTIES",
  "MINERALS", "ROYALTIES", "FUND", "PARTNERSHIP", "ENTERPRISES", "INDUSTRIES", "SERVICES", "GROUP", "ENERGY", "OIL",
  "GAS", "PIPE", "PIPELINE", "DRILLING", "OPERATING", "OPERATIONS", "REALTY", "DEVELOPMENT", "CONSTRUCTION",
  "TRUCKING", "FARMS", "RANCH", "CATTLE", "ROYALTY",
]);

/** Extract the fields we need from one RFC-4180 record; `complete` is false when stray quotes break quote parity. */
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
  return { fields: wanted, complete: wanted.length > FIELDS.zip };
}

const UNUSABLE = new Set(["", "UNKNOWN", "UNK", "UNKN", "N/A", "NA", "NONE", "NULL", "-"]);
/** A value that identifies a place: not blank, not a sentinel, and not a zero-filled ZIP placeholder. */
function usablePlace(value) {
  const text = (value ?? "").replace(/\s+/g, " ").trim().toUpperCase();
  return UNUSABLE.has(text) ? null : text;
}
function usableAddress(value) {
  const text = usablePlace(value);
  if (!text) return null;
  if (/^0+$/.test(text) || /^0+0$/.test(text)) return null;
  return text;
}
const usableZip = (value) => {
  const text = (value ?? "").trim();
  return /^\d{5}(?:-\d{4})?$/.test(text) && text !== "00000" ? text : null;
};

/** Surname + given tokens for a person row; joint owners keep the first named owner; entities are skipped. */
function personTokens(ownerName) {
  let name = ownerName.replace(/\s+/g, " ").trim().toUpperCase();
  if (!name) return null;
  const amp = name.indexOf("&");
  if (amp > 0) name = name.slice(0, amp).trim();
  const tokens = name.split(" ").filter(Boolean);
  if (tokens.length < 2) return null;
  if (tokens.some((token) => ENTITY_TOKENS.has(token))) return null;
  const surname = tokens[0].replace(/[^A-Z' -]/g, "");
  const given = tokens[1].replace(/[^A-Z' -]/g, "");
  if (!surname || !given) return null;
  return { surname, given };
}

/** Deterministic sample of the recalled names: smallest sha256 keys. */
const recalled = match.names
  .map((name, index) => ({ ...name, index }))
  .filter((name) => name.matchedRows > 0);
if (SAMPLE_N > recalled.length) fail(2, `sample size ${SAMPLE_N} exceeds the ${recalled.length} recalled names`);
const sampled = recalled
  .map((name) => ({
    ...name,
    key: createHash("sha256").update(`${SEED}|${name.index}|${name.surname}|${name.given}`).digest("hex"),
  }))
  .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
  .slice(0, SAMPLE_N)
  .sort((a, b) => a.index - b.index);

const byKey = new Map();
for (const name of sampled) byKey.set(`${name.surname}|${name.initial}`, { name, rows: [] });

const hash = createHash("sha256");
let carry = "";
let lineNo = 0;
let dataRows = 0;
let malformedRows = 0;
let header = null;

function account(line) {
  const { fields, complete } = pickFields(line);
  dataRows++;
  if (!complete) malformedRows++;
  const person = personTokens(fields[FIELDS.ownerName] ?? "");
  if (!person) return;
  const entry = byKey.get(`${person.surname}|${person.given[0]}`);
  if (!entry) return;
  const city = complete ? usablePlace(fields[FIELDS.city]) : null;
  const address1 = complete ? usableAddress(fields[FIELDS.address1]) : null;
  const address2 = complete ? usableAddress(fields[FIELDS.address2]) : null;
  const address3 = complete ? usableAddress(fields[FIELDS.address3]) : null;
  const state = complete ? usablePlace(fields[FIELDS.state]) : null;
  const zip = complete ? usableZip(fields[FIELDS.zip]) : null;
  entry.rows.push({
    givenToken: person.given,
    city,
    address: address1 ?? address2 ?? address3,
    address2,
    address3,
    state,
    zip,
  });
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
      if (header[FIELDS.ownerName] !== "OwnerName" || header[FIELDS.city] !== "OwnerCity" || header[FIELDS.address1] !== "OwnerAddress1") {
        fail(2, `unexpected header: ${header.join(",")}`);
      }
      continue;
    }
    if (!line) continue;
    account(line);
  }
}
if (carry.trim()) account(carry);

/** Classify one sampled name from its matching rows. Conservative, and the rule is the docstring above. */
function classify(entry) {
  const { name, rows } = entry;
  const wantedGiven = name.given.toUpperCase();
  const fullNameRows = rows.filter((row) => row.givenToken.length > 1 && row.givenToken === wantedGiven);
  const addressedRows = fullNameRows.filter((row) => row.city && row.address);
  const cityRows = fullNameRows.filter((row) => row.city);
  const distinctAddresses = new Set(
    addressedRows.map((row) => `${row.address}|${row.city}|${row.state ?? ""}|${row.zip ?? ""}`),
  );
  const distinctCities = new Set(fullNameRows.map((row) => row.city).filter(Boolean));
  return {
    surname: name.surname,
    given: name.given,
    sampledIndex: name.index,
    matchedRows: rows.length,
    fullGivenNameRows: fullNameRows.length,
    fullGivenCityRows: cityRows.length,
    fullGivenAddressedRows: addressedRows.length,
    distinctFullNameAddresses: distinctAddresses.size,
    distinctFullNameCities: distinctCities.size,
    plausible: addressedRows.length > 0,
    // Evidence a reader can audit: up to five distinct full-name addresses, never the whole file.
    evidence: [...distinctAddresses].slice(0, 5),
  };
}

const decisions = sampled.map((name) => classify(byKey.get(`${name.surname}|${name.initial}`)));
const plausible = decisions.filter((row) => row.plausible).length;
const singleAddress = decisions.filter((row) => row.plausible && row.distinctFullNameAddresses === 1).length;
const n = decisions.length;

/** Wilson score interval; a zero denominator is undefined, not 0%. */
function wilson95(hits, denominator, z = 1.96) {
  if (!Number.isInteger(denominator) || denominator <= 0) {
    throw new Error("wilson95: zero denominator — a rate over no names is not 0%, it is undefined");
  }
  const p = hits / denominator;
  const d = 1 + (z * z) / denominator;
  const centre = (p + (z * z) / (2 * denominator)) / d;
  const half = (z * Math.sqrt((p * (1 - p)) / denominator + (z * z) / (4 * denominator * denominator))) / d;
  return [Math.max(0, centre - half), Math.min(1, centre + half)];
}

const interval = wilson95(plausible, n);
if (interval[0] > interval[1]) fail(2, "the computed interval is inverted");
const singleAddressInterval = wilson95(singleAddress, n);

const payload = {
  schema: "paystage-oklahoma-precision/v1",
  row: 789,
  measuredAt: new Date().toISOString(),
  question:
    "Of the Oklahoma name matches, what share plausibly belong to one person — a matching record carrying the sampled full given name plus a usable city and street address?",
  definition: {
    recall:
      "names that matched at least one record by last name + given-name initial (#704). A common name returns a record for someone else, so this is recall, not precision.",
    precision:
      "matches that plausibly belong to one person: a matching row carries the sampled full given name AND a usable OwnerCity AND a usable OwnerAddress1. The city/address is the second identifier in the file; an initial-only or address-less record is not evidence the owner is the person screened.",
    not: "this is a name-to-address corroboration rate. It is not a claim probability and it does not confirm or revise the price band's 1–5% input, which is about whether a specific screened person owns property.",
  },
  sample: {
    frame: "the 638 names with at least one match in data/r704/ok-match.json",
    frameSize: recalled.length,
    n,
    seed: SEED,
    method: "hit names ordered by sha256('<seed>|<index>|<surname>|<given>'); the smallest n keys are taken",
    file: "data/r789/precision.json",
  },
  source: {
    url: match.source.url,
    fileName: match.source.fileName,
    sha256: hash.digest("hex"),
    expectedSha256: match.source.sha256,
    bytes: statSync(CSV).size,
    dataRows,
    malformedRows,
  },
  counts: {
    sampled: n,
    plausible,
    notPlausible: n - plausible,
  },
  rate: plausible / n,
  wilson95: interval,
  sensitivity: {
    singleAddress: {
      label:
        "stricter: the sampled full name resolves to exactly one address, so the name does not fan out across several homonymous people (a person with two claims is counted as not-single-address here, which makes this a floor)",
      plausible: singleAddress,
      denominator: n,
      rate: singleAddress / n,
      wilson95: singleAddressInterval,
    },
  },
  decisions,
};

const hashMatches = payload.source.sha256 === payload.source.expectedSha256;
if (!hashMatches) console.error(`r789-precision: WARNING — CSV sha256 ${payload.source.sha256} does not match #704's ${payload.source.expectedSha256}`);

mkdirSync(dirname(OUT), { recursive: true });
writeFileSync(OUT, `${JSON.stringify(payload, null, 2)}\n`);
console.log(
  `r789-precision: ${plausible}/${n} plausible (${(100 * plausible / n).toFixed(2)}%, 95% CI ${(100 * interval[0]).toFixed(2)}–${(100 * interval[1]).toFixed(2)}%) · sample ${SEED} · ${dataRows.toLocaleString("en-US")} rows → ${OUT.replace(`${ROOT}/`, "")}`,
);
