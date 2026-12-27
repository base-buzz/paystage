#!/usr/bin/env node
/**
 * Build the multi-list sanctioned-address index (#2107).
 *
 * The existing `SANCTIONED_ADDRESSES` set is the OFAC SDN EVM-only (ETH) set enforced by
 * `evaluate.ts`. This index is a separate, labelled record of crypto addresses from:
 *
 *   - OFAC SDN CSV remarks: "Digital Currency Address - <PREFIX> <ADDRESS>"
 *   - EU FSF consolidated XML <remark>: "Known ... blockchain wallet addresses: ETH: 0x... BTC: ..."
 *   - UK Sanctions List CSV "Other Information": "Digital Currency Address: <PREFIX> <ADDRESS>"
 *   - UN consolidated XML: checked for addresses (0 on 2026-12-26; the only "Wallet" is a surname)
 *
 * The EU text splits one Tron address across a newline (`TNZxGWCwvsHr6JxQxzoeDXV5` / `97Yf7Zb7nV`)
 * and R951 saw it printed with a space. A 34-character T... address is joined only when the compact
 * form is a valid Tron address, and the joined form is what matches the SDN. The EU and UK reuse
 * terms are UNVERIFIED; the generated header and metadata say so and the rows are never labelled
 * as OFAC SDN.
 *
 *   node scripts/build-sanctioned-address-index.mjs
 *   node scripts/build-sanctioned-address-index.mjs --offline-dir <dir> --read-date 2026-12-26 \
 *     --out packages/preflight/src/sanctioned-address-index.ts
 *
 * Offline mode reads sdn.csv, eu-fsf.xml, uk.csv and un.xml from <dir>; a sources.json there may
 * carry `{ "ofac-sdn": { "file": "...", "sourceDate": "2026-12-18" } }`. Dates are derived from
 * the files/headers, never from the clock, except the date this build read them (`--read-date`).
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { parseCsv, parseUkDate } from "./build-sanctions-index.mjs";
import {
  dedupeAddressRows,
  evaluateAddressRebuild,
  KNOWN_PREFIXES,
} from "./lib/sanctioned-address-rebuild-guard.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const DEFAULT_OUT = join(ROOT, "packages", "preflight", "src", "sanctioned-address-index.ts");

/** A rebuild that the guard refused: the caller prints every line and exits 3, keeping the live index (#2117). */
export class AddressRebuildRefusal extends Error {
  constructor(refusals) {
    const lines = refusals.map((refusal) => refusal.message);
    super(`sanctioned-address-index: rebuild refused; live index kept\n${lines.map((line) => `  - ${line}`).join("\n")}`);
    this.name = "AddressRebuildRefusal";
    this.refusals = refusals;
  }
}

/** Find the end of the JSON object starting at `start` (brace matching that respects JSON strings). */
function findJsonObjectEnd(source, start) {
  if (source[start] !== "{") return -1;
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let index = start; index < source.length; index += 1) {
    const char = source[index];
    if (inString) {
      if (escaped) escaped = false;
      else if (char === "\\") escaped = true;
      else if (char === '"') inString = false;
      continue;
    }
    if (char === '"') inString = true;
    else if (char === "{") depth += 1;
    else if (char === "}") {
      depth -= 1;
      if (depth === 0) return index;
    }
  }
  return -1;
}

/**
 * Read `SANCTIONED_ADDRESS_INDEX_META` out of the generated TypeScript without executing it: find
 * the `SANCTIONED_ADDRESS_INDEX_META ... = ` marker and JSON.parse the object up to its closing
 * brace (the statement's `;` follows). Returns the meta object, or null when the marker is absent.
 */
export function parseIndexBaseline(source) {
  const marker = /SANCTIONED_ADDRESS_INDEX_META\b[^=]*=/.exec(source);
  if (!marker) return null;
  const start = marker.index + marker[0].length;
  let brace = start;
  while (brace < source.length && /\s/.test(source[brace])) brace += 1;
  if (source[brace] !== "{") return null;
  const end = findJsonObjectEnd(source, brace);
  if (end < 0) throw new Error("SANCTIONED_ADDRESS_INDEX_META object is not closed");
  return JSON.parse(source.slice(brace, end + 1));
}

/**
 * The committed index's meta, read before a rebuild starts. A missing file returns null so a fresh
 * build skips the count-drop and list-date checks (and says so in its meta); a corrupt marker or JSON
 * is an error, not a silent skip.
 */
export function readIndexBaseline({ indexPath = DEFAULT_OUT } = {}) {
  if (!existsSync(indexPath)) return null;
  return parseIndexBaseline(readFileSync(indexPath, "utf8"));
}

export const SDN_CSV_URL =
  "https://sanctionslistservice.ofac.treas.gov/api/PublicationPreview/exports/SDN.CSV";
export const EU_XML_URL =
  "https://webgate.ec.europa.eu/fsd/fsf/public/files/xmlFullSanctionsList_1_1/content?token=dG9rZW4tMjAxNw";
export const UK_CSV_URL = "https://sanctionslist.fcdo.gov.uk/docs/UK-Sanctions-List.csv";
export const UN_XML_URL = "https://scsanctions.un.org/resources/xml/en/consolidated.xml";

const FETCH_TIMEOUT_MS = 900_000;

/** The labels and licence values the screen and the JSON both print. The EU/UK terms are not read. */
export const LISTS = {
  "ofac-sdn": {
    label: "OFAC SDN",
    screenLabel: "OFAC SDN · public domain",
    licence: "public domain (US gov)",
  },
  "eu-fsf-consolidated": {
    label: "EU FSF consolidated list",
    screenLabel: "EU FSF · EU reuse terms unverified",
    licence: "EU reuse terms — unverified",
  },
  "uk-sanctions-list": {
    label: "UK Sanctions List",
    screenLabel: "UK · OGL likely, unverified",
    licence: "OGL — unverified",
  },
};

export const LICENCE_NOTE =
  "OFAC SDN is public domain (US government work). The EU reuse terms and the UK's OGL terms are UNVERIFIED here — " +
  "a commercial screen using the EU or UK addresses needs those terms read first. These rows are separate list records, " +
  "not OFAC SDN matches, and are not merged into the evaluator's OFAC-only EVM set.";

/** Exact strings used by the R951 note that this build corrects. */
export const R951_CORRECTION =
  "R951 reported 10 EU addresses on 2 entities and 7 EU-only. The EU FSF XML fetched for this build " +
  "(32,532,294 bytes, generationDate 2026-12-16) carries 9 addresses: Garantex's six (ETH, three BTC, BSC, TRX) " +
  "and Grinex's three TRX. R951's own address list names six Garantex addresses. This build records the verified " +
  "9 addresses and 6 EU-only (3 in the SDN) and does not invent a tenth.";

/* ---------------------------------------------------------------------------------------------------------------- */
/* address normalisation and form                                                                                    */
/* ---------------------------------------------------------------------------------------------------------------- */

/**
 * A 34-character Tron address is sometimes printed with whitespace inside it. Join only when the compact
 * form is a valid Tron address; otherwise leave the value untouched. EVM 0x addresses are lowercased.
 */
export function normaliseAddress(raw) {
  let value = String(raw ?? "").trim().replace(/[;,]+$/, "").trim();
  const compact = value.replace(/\s+/g, "");
  if (/^T[1-9A-HJ-NP-Za-km-z]{33}$/.test(compact)) return compact;
  if (/^0x[0-9a-fA-F]{40}$/.test(compact)) return compact.toLowerCase();
  return value;
}

/** The search key: EVM case-insensitive, everything else exact. The index stores normalised values already. */
export function searchKey(address) {
  return normaliseAddress(address);
}

export function isAddress(value) {
  return (
    /^0x[0-9a-f]{40}$/i.test(value) ||
    /^bc1[a-z0-9]{20,}$/.test(value) ||
    /^[13][1-9A-HJ-NP-Za-km-z]{25,34}$/.test(value) ||
    /^T[1-9A-HJ-NP-Za-km-z]{33}$/.test(value)
  );
}

/** Infer the chain family from the address form, not from a printed prefix (USDT/USDC are tokens). */
export function inferChain(address) {
  if (/^0x[0-9a-f]{40}$/i.test(address)) return "evm";
  if (/^bc1[a-z0-9]+$/.test(address) || /^[13][1-9A-HJ-NP-Za-km-z]{25,34}$/.test(address)) return "bitcoin";
  if (/^T[1-9A-HJ-NP-Za-km-z]{33}$/.test(address)) return "tron";
  if (/^[LM][1-9A-HJ-NP-Za-km-z]{25,34}$/.test(address)) return "litecoin";
  if (/^[X][1-9A-HJ-NP-Za-km-z]{25,34}$/.test(address)) return "dash";
  if (/^[D][1-9A-HJ-NP-Za-km-z]{25,34}$/.test(address)) return "dogecoin";
  if (/^[4][0-9AB][1-9A-HJ-NP-Za-km-z]{93,105}$/.test(address)) return "monero";
  if (/^(t1|t3|zs|zc)[1-9A-HJ-NP-Za-km-z]+$/.test(address)) return "zcash";
  return "unknown";
}

/** What the publisher printed as the chain/prefix, or the inferred family when nothing was printed. */
function printedChainFromForm(address) {
  const family = inferChain(address);
  if (family === "bitcoin") return "BTC";
  if (family === "tron") return "TRX";
  if (family === "evm") return "EVM";
  if (family === "litecoin") return "LTC";
  if (family === "monero") return "XMR";
  if (family === "dash") return "DASH";
  if (family === "dogecoin") return "DOGE";
  if (family === "zcash") return "ZEC";
  return family === "unknown" ? "UNKNOWN" : family.toUpperCase();
}

function uniqueSorted(values) {
  return [...new Set(values.filter(Boolean))].sort();
}

function inferChainsFor(address) {
  const family = inferChain(address);
  return family === "unknown" ? [] : [family];
}

/* ---------------------------------------------------------------------------------------------------------------- */
/* entity naming                                                                                                     */
/* ---------------------------------------------------------------------------------------------------------------- */

/** Map the known Garantex/Grinex names to one label across lists; leave every other entity as printed. */
export function canonicalEntity(name) {
  const value = String(name ?? "").replace(/\s+/g, " ").trim();
  if (!value) return null;
  if (/garantex/i.test(value)) return "Garantex";
  if (/grinex/i.test(value)) return "Grinex";
  return value;
}

/* ---------------------------------------------------------------------------------------------------------------- */
/* OFAC SDN CSV                                                                                                                                                                                                                      */
/* ---------------------------------------------------------------------------------------------------------------- */

const OFAC_CLAUSE = /Digital Currency Address\s*-\s*([A-Za-z0-9]+)\s+([A-Za-z0-9]{20,})/g;

/**
 * Parse the 521 `Digital Currency Address - <PREFIX> <ADDRESS>` clauses (514 distinct addresses) from the
 * SDN CSV remarks. Addresses are grouped by normalised value; a value listed under several prefixes or entries
 * keeps every prefix and entity, so two readings of one address are not silently collapsed to one.
 */
export function parseOfacAddresses(csvText) {
  const rows = parseCsv(csvText);
  const groups = new Map();
  let clauses = 0;
  const entriesWithClauses = new Set();
  for (const row of rows) {
    if (row.length < 12) continue;
    const entNum = String(row[0] ?? "").trim();
    if (!/^\d+$/.test(entNum)) continue;
    const name = canonicalEntity(row[1]);
    if (!name) continue;
    const remarks = row[11] ?? "";
    for (const match of remarks.matchAll(OFAC_CLAUSE)) {
      const prefix = match[1];
      const address = normaliseAddress(match[2]);
      // The clause regex already binds the address to a publisher prefix; the SDN carries chains this
      // index does not otherwise validate (XMR, SOL, …), so keep every 20+ character clause address.
      if (address.length < 20) continue;
      clauses += 1;
      entriesWithClauses.add(entNum);
      let group = groups.get(address);
      if (!group) {
        group = { address, chains: new Set(), inferredChains: new Set(), entities: new Set() };
        groups.set(address, group);
      }
      group.chains.add(prefix);
      for (const family of inferChainsFor(address)) group.inferredChains.add(family);
      group.entities.add(name);
    }
  }
  const entries = [...groups.values()].map((group) => {
    const entities = uniqueSorted([...group.entities]);
    return {
      address: group.address,
      chains: uniqueSorted([...group.chains]),
      inferredChains: uniqueSorted([...group.inferredChains]),
      entity: entities.find((name) => name === "Garantex" || name === "Grinex") ?? entities[0] ?? null,
      entities,
    };
  });
  return { entries, clauses, entriesWithClauses: entriesWithClauses.size };
}

/* ---------------------------------------------------------------------------------------------------------------- */
/* EU FSF consolidated XML                                                                                            */
/* ---------------------------------------------------------------------------------------------------------------- */

const EU_REMARK_HEADER =
  /Known\b[^\n<]{0,120}?blockchain\s+wallet\b[^\n<]{0,40}?addresses?\s*:?/gi;

function decodeXml(value) {
  return String(value ?? "")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'");
}

function isTronFragment(value) {
  return /^[1-9A-HJ-NP-Za-km-z]{1,34}$/.test(value);
}

/**
 * Parses the address body after a "Known ... blockchain wallet addresses" header in one remark. Labels are
 * returned as printed; the Grinex rows have no labels, so the chain is inferred and printed as TRX.
 */
export function parseEuRemark(remark) {
  const text = decodeXml(remark);
  const headers = [...text.matchAll(EU_REMARK_HEADER)];
  if (headers.length === 0) return [];
  const found = [];
  for (let headerIndex = 0; headerIndex < headers.length; headerIndex += 1) {
    const start = headers[headerIndex].index + headers[headerIndex][0].length;
    const end = headerIndex + 1 < headers.length ? headers[headerIndex + 1].index : text.length;
    const body = text.slice(start, end);
    let pendingChain = null;
    let fragment = "";
    let fragmentChain = null;
    const emit = (address, chain) => {
      const normalised = normaliseAddress(address);
      if (!isAddress(normalised)) return;
      const chainLabel = chain ?? printedChainFromForm(normalised);
      found.push({ address: normalised, chains: [chainLabel] });
    };
    const flushFragment = () => {
      if (!fragment) return;
      if (isAddress(normaliseAddress(fragment))) emit(fragment, fragmentChain);
      fragment = "";
      fragmentChain = null;
    };

    for (const rawLine of body.split(/\r?\n/)) {
      let line = rawLine.trim().replace(/[;,]+$/, "").trim();
      if (!line) continue;
      let chain = pendingChain;
      let rest = line;
      const label = /^([A-Za-z][A-Za-z0-9]{1,9})\s*:\s*(.*)$/.exec(line);
      if (label) {
        chain = label[1];
        pendingChain = chain;
        rest = label[2].trim();
        if (!rest) continue;
      }
      const tokens = rest.split(/\s+/).filter(Boolean);
      if (tokens.length === 0) continue;

      // A whole line can be the broken Tron address printed with a space (R951's shape). Complete addresses
      // on one line are kept separate so two real addresses are never concatenated.
      if (tokens.length > 1 && tokens.every(isAddress)) {
        flushFragment();
        for (const token of tokens) emit(token, chain);
        continue;
      }
      if (tokens.length > 1) {
        const joined = tokens.join("");
        if (isAddress(normaliseAddress(joined))) {
          flushFragment();
          emit(joined, chain);
          continue;
        }
      }
      if (tokens.length === 1) {
        const token = tokens[0];
        if (isAddress(normaliseAddress(token))) {
          flushFragment();
          emit(token, chain);
          continue;
        }
        // A Tron address split across lines (the EU XML prints TNZx... and 97Yf... on separate lines).
        if ((fragment || token.startsWith("T")) && isTronFragment(token)) {
          if (!fragment) fragmentChain = chain;
          fragment += token;
          if (isAddress(normaliseAddress(fragment))) flushFragment();
          continue;
        }
      }
      // Anything that is not an address fragment is ignored; the remark is free text. The caller asserts a
      // non-zero parse so a format change cannot silently yield an empty EU set.
    }
    flushFragment();
  }
  return found;
}

/** Parse every sanctionEntity whose remarks carry the wallet-address clause. */
export function parseEuAddresses(xml) {
  const entries = [];
  const blockRe = /<sanctionEntity\b[\s\S]*?<\/sanctionEntity>/g;
  let block;
  while ((block = blockRe.exec(xml))) {
    const body = block[0];
    if (!/blockchain\s+wallet\b/i.test(body)) continue;
    const names = [...body.matchAll(/<nameAlias\b[^>]*wholeName="([^"]*)"/g)].map((match) =>
      decodeXml(match[1]),
    );
    const entity = canonicalEntity(names.find((name) => /garantex|grinex/i.test(name)) ?? names[0] ?? null);
    for (const remarkMatch of body.matchAll(/<remark>([\s\S]*?)<\/remark>/g)) {
      const addresses = parseEuRemark(remarkMatch[1]);
      for (const address of addresses) {
        entries.push({ ...address, entity });
      }
    }
  }
  // One entry per address in the list; merge chain labels if the publisher printed the same address twice.
  const merged = new Map();
  for (const entry of entries) {
    let group = merged.get(entry.address);
    if (!group) {
      group = { address: entry.address, chains: new Set(), inferredChains: new Set(), entity: entry.entity };
      merged.set(entry.address, group);
    }
    for (const chain of entry.chains) group.chains.add(chain);
    for (const family of inferChainsFor(entry.address)) group.inferredChains.add(family);
    if (!group.entity && entry.entity) group.entity = entry.entity;
  }
  return {
    entries: [...merged.values()].map((group) => ({
      address: group.address,
      chains: uniqueSorted([...group.chains]),
      inferredChains: uniqueSorted([...group.inferredChains]),
      entity: group.entity,
      entities: group.entity ? [group.entity] : [],
    })),
  };
}

export function parseEuGenerationDate(xml) {
  const match = /generationDate="([^"]+)"/.exec(xml);
  return match ? match[1].slice(0, 10) : null;
}

/* ---------------------------------------------------------------------------------------------------------------- */
/* UK Sanctions List CSV                                                                                             */
/* ---------------------------------------------------------------------------------------------------------------- */

const UK_ADDRESS = /Digital Currency Address\s*:\s*([A-Za-z0-9]+)\s+([A-Za-z0-9]{20,})/g;

/** The UK list repeats the same address on name-variation rows, so group by normalised address. */
export function parseUkAddresses(csvText) {
  const rows = parseCsv(csvText);
  const headerIndex = rows.findIndex(
    (row) => row.some((cell) => cell.trim() === "Unique ID") && row.some((cell) => cell.trim() === "Other Information"),
  );
  if (headerIndex < 0) throw new Error("UK Sanctions List CSV has no header row");
  const header = rows[headerIndex].map((cell) => cell.trim());
  const col = (name) => header.indexOf(name);
  const otherIndex = col("Other Information");
  const nameIndexes = ["Name 1", "Name 2", "Name 3", "Name 4", "Name 5", "Name 6"].map(col).filter((index) => index >= 0);
  const groups = new Map();
  for (const row of rows.slice(headerIndex + 1)) {
    const other = row[otherIndex] ?? "";
    if (!/Digital Currency Address/i.test(other)) continue;
    const name = canonicalEntity(
      nameIndexes
        .map((index) => String(row[index] ?? "").trim())
        .filter(Boolean)
        .join(" "),
    );
    if (!name) continue;
    for (const match of other.matchAll(UK_ADDRESS)) {
      const address = normaliseAddress(match[2]);
      if (!isAddress(address)) continue;
      let group = groups.get(address);
      if (!group) {
        group = { address, chains: new Set(), inferredChains: new Set(), entities: new Set() };
        groups.set(address, group);
      }
      group.chains.add(match[1]);
      for (const family of inferChainsFor(address)) group.inferredChains.add(family);
      group.entities.add(name);
    }
  }
  return {
    entries: [...groups.values()].map((group) => {
      const entities = uniqueSorted([...group.entities]);
      return {
        address: group.address,
        chains: uniqueSorted([...group.chains]),
        inferredChains: uniqueSorted([...group.inferredChains]),
        entity: entities[0] ?? null,
        entities,
      };
    }),
  };
}

export function parseUkReportDate(csvText) {
  const firstLine = csvText.replace(/^\uFEFF/, "").split(/\r?\n/, 1)[0] ?? "";
  const match = /Report Date:\s*([^\n]+)/i.exec(firstLine);
  return match ? parseUkDate(match[1]) : null;
}

/* ---------------------------------------------------------------------------------------------------------------- */
/* UN consolidated XML                                                                                               */
/* ---------------------------------------------------------------------------------------------------------------- */

const UN_ADDRESS_PATTERNS = [
  /\b0x[0-9a-fA-F]{40}\b/g,
  /\bbc1[a-z0-9]{20,}\b/g,
  /\b[13][1-9A-HJ-NP-Za-km-z]{25,34}\b/g,
  /\bT[1-9A-HJ-NP-Za-km-z]{33}\b/g,
  /\b[LM][1-9A-HJ-NP-Za-km-z]{25,34}\b/g,
];

/** The UN consolidated list has no crypto-address clause; this returns every address-shaped token it does have. */
export function parseUnAddresses(xml) {
  const found = new Set();
  for (const pattern of UN_ADDRESS_PATTERNS) {
    for (const match of xml.matchAll(pattern)) found.add(normaliseAddress(match[0]));
  }
  return [...found];
}

export function parseUnDate(xml) {
  const match = /dateGenerated="([^"]+)"/.exec(xml);
  return match ? match[1].slice(0, 10) : null;
}

/** The only "Wallet" in the 2026-12-26 UN XML is a surname, not an address clause; recorded for the manifest. */
export function unWalletNote(xml) {
  const hasWalletSurname = /\bWallet\s+Sidi\b/.test(xml);
  return hasWalletSurname ? "the only 'Wallet' is a surname (Wallet Sidi)" : "no 'Wallet' token in the file";
}

/* ---------------------------------------------------------------------------------------------------------------- */
/* build and serialise                                                                                               */
/* ---------------------------------------------------------------------------------------------------------------- */

function compareText(a, b) {
  return a === b ? 0 : a < b ? -1 : 1;
}

export function sha256(buffer) {
  return createHash("sha256").update(buffer).digest("hex");
}

const LIST_ORDER = ["ofac-sdn", "eu-fsf-consolidated", "uk-sanctions-list"];

function withList(entries, list, source, readDate, sdnKeys) {
  return entries.map((entry) => ({
    address: entry.address,
    list,
    licence: LISTS[list].licence,
    source,
    date: readDate,
    entity: entry.entity ?? null,
    chains: entry.chains ?? [],
    inferredChains: entry.inferredChains ?? inferChainsFor(entry.address),
    duplicateOfSdn: list === "ofac-sdn" ? false : sdnKeys.has(searchKey(entry.address)),
  }));
}

/**
 * Combine the parsed lists into the labelled index and its manifest. The SDN set is the OFAC CSV address
 * set (514 distinct on 2026-12-26); EU/UK entries are flagged duplicates of it, never merged into it.
 */
export function buildAddressIndex({
  ofac,
  eu,
  uk,
  un,
  sources,
  readDate,
}) {
  if (ofac.entries.length === 0) throw new Error("OFAC SDN CSV parsed zero Digital Currency Address clauses");
  if (eu.entries.length === 0) throw new Error("EU FSF XML parsed zero wallet addresses");
  if (uk.entries.length === 0) throw new Error("UK Sanctions List CSV parsed zero Digital Currency Address clauses");
  if (un.addresses.length > 0) {
    throw new Error(`UN consolidated XML now carries ${un.addresses.length} address(es); extend the index before shipping`);
  }

  const sdnKeys = new Set(ofac.entries.map((entry) => searchKey(entry.address)));
  const entries = [
    ...withList(ofac.entries, "ofac-sdn", sources["ofac-sdn"].url, readDate, sdnKeys),
    ...withList(eu.entries, "eu-fsf-consolidated", sources["eu-fsf-consolidated"].url, readDate, sdnKeys),
    ...withList(uk.entries, "uk-sanctions-list", sources["uk-sanctions-list"].url, readDate, sdnKeys),
  ].sort(
    (a, b) =>
      LIST_ORDER.indexOf(a.list) - LIST_ORDER.indexOf(b.list) ||
      compareText(a.address.toLowerCase(), b.address.toLowerCase()) ||
      compareText(a.address, b.address),
  );

  const perList = (list) => entries.filter((entry) => entry.list === list);
  const euEntries = perList("eu-fsf-consolidated");
  const ukEntries = perList("uk-sanctions-list");
  const euDuplicates = euEntries.filter((entry) => entry.duplicateOfSdn).length;
  const ukDuplicates = ukEntries.filter((entry) => entry.duplicateOfSdn).length;
  const allKeys = new Set(entries.map((entry) => searchKey(entry.address)));
  const meta = {
    schemaVersion: 1,
    generatedBy: "scripts/build-sanctioned-address-index.mjs",
    readDate,
    lists: {
      "ofac-sdn": {
        ...LISTS["ofac-sdn"],
        source: sources["ofac-sdn"].url,
        sourceDate: sources["ofac-sdn"].sourceDate,
        sha256: sources["ofac-sdn"].sha256,
        bytes: sources["ofac-sdn"].bytes,
        addresses: perList("ofac-sdn").length,
        clauses: ofac.clauses,
        entries: ofac.entriesWithClauses,
        newVsSdn: 0,
        duplicatesOfSdn: 0,
      },
      "eu-fsf-consolidated": {
        ...LISTS["eu-fsf-consolidated"],
        source: sources["eu-fsf-consolidated"].url,
        sourceDate: sources["eu-fsf-consolidated"].sourceDate,
        sha256: sources["eu-fsf-consolidated"].sha256,
        bytes: sources["eu-fsf-consolidated"].bytes,
        addresses: euEntries.length,
        entities: uniqueSorted(euEntries.map((entry) => entry.entity)),
        newVsSdn: euEntries.length - euDuplicates,
        duplicatesOfSdn: euDuplicates,
      },
      "uk-sanctions-list": {
        ...LISTS["uk-sanctions-list"],
        source: sources["uk-sanctions-list"].url,
        sourceDate: sources["uk-sanctions-list"].sourceDate,
        sha256: sources["uk-sanctions-list"].sha256,
        bytes: sources["uk-sanctions-list"].bytes,
        addresses: ukEntries.length,
        entities: uniqueSorted(ukEntries.map((entry) => entry.entity)),
        newVsSdn: ukEntries.length - ukDuplicates,
        duplicatesOfSdn: ukDuplicates,
      },
    },
    un: {
      label: "UN consolidated list",
      source: sources["un-consolidated"].url,
      sourceDate: sources["un-consolidated"].sourceDate,
      sha256: sources["un-consolidated"].sha256,
      bytes: sources["un-consolidated"].bytes,
      addresses: un.addresses.length,
      note: un.note,
    },
    totals: {
      addresses: entries.length,
      distinctAddresses: allKeys.size,
      newVsSdn: entries.filter((entry) => entry.duplicateOfSdn === false && entry.list !== "ofac-sdn").length,
      euAddresses: euEntries.length,
      euNewVsSdn: euEntries.length - euDuplicates,
      ukAddresses: ukEntries.length,
      ukNewVsSdn: ukEntries.length - ukDuplicates,
      unAddresses: un.addresses.length,
    },
    licenceNote: LICENCE_NOTE,
    correction: {
      claim: "R951 reported 10 EU addresses and 7 EU-only",
      verified: "The fetched EU XML has 9 addresses (6 Garantex, 3 Grinex) and 6 EU-only; R951's own list names six Garantex addresses.",
      text: R951_CORRECTION,
    },
  };
  return { entries, meta };
}

function sourceHeader(meta) {
  const lines = [];
  for (const [id, source] of Object.entries(meta.lists)) {
    lines.push(
      ` *   ${source.label} — ${source.source} · list date ${source.sourceDate} · read ${meta.readDate} · ${source.licence}`,
    );
  }
  lines.push(
    ` *   ${meta.un.label} — ${meta.un.source} · dateGenerated ${meta.un.sourceDate} · read ${meta.readDate} · ${meta.un.addresses} crypto addresses (${meta.un.note})`,
  );
  return lines.join("\n");
}

/** The generated TypeScript module, header included. Exported so the build can be reproducible in a test. */
export function renderAddressIndexModule({ entries, meta }) {
  const eu = meta.lists["eu-fsf-consolidated"];
  const uk = meta.lists["uk-sanctions-list"];
  const ofac = meta.lists["ofac-sdn"];
  const header = `/**
 * Multi-list sanctioned-address index, generated — do not edit.
 * Generated by scripts/build-sanctioned-address-index.mjs.
 *
 * Sources (URL · list date · date read · licence):
${sourceHeader(meta)}
 *
 * Counts: OFAC SDN ${ofac.clauses} Digital Currency Address clauses → ${ofac.addresses} distinct addresses
 *   (${ofac.entries} entries); EU ${eu.addresses} addresses on 2 entities (Garantex ${entries.filter((entry) => entry.list === "eu-fsf-consolidated" && entry.entity === "Garantex").length}, Grinex ${entries.filter((entry) => entry.list === "eu-fsf-consolidated" && entry.entity === "Grinex").length}),
 *   ${eu.newVsSdn} of ${eu.addresses} EU-only (not in SDN); UK ${uk.addresses} addresses (all ${uk.duplicatesOfSdn} duplicates of SDN, ${uk.newVsSdn} new); UN ${meta.un.addresses} addresses.
 *
 * LICENCE: OFAC SDN is public domain (US gov). EU reuse terms — unverified; UK OGL — unverified.
 * A commercial screen using the EU or UK addresses needs those terms read first. Do not describe an
 * EU or UK address as an OFAC SDN match, and do not merge these rows into the evaluator's OFAC-only
 * EVM set (packages/preflight/src/sanctioned-addresses.ts).
 *
 * R951 claimed 10 EU addresses on 2 entities and 7 EU-only. The fetched XML has 9 addresses
 * (Garantex 6, Grinex 3) and 6 EU-only (3 in the SDN); R951's own list names six Garantex
 * addresses. The verified 9 / 6 is recorded here and no address is invented to reach 10.
 *
 * Refresh with \`node scripts/build-sanctioned-address-index.mjs\`.
 */`;

  return `${header}
export type SanctionedAddressList = "ofac-sdn" | "eu-fsf-consolidated" | "uk-sanctions-list";

export type SanctionedAddressLicence =
  | "public domain (US gov)"
  | "EU reuse terms — unverified"
  | "OGL — unverified";

export interface SanctionedAddressEntry {
  address: string;
  list: SanctionedAddressList;
  licence: SanctionedAddressLicence;
  source: string;
  date: string;
  entity: string | null;
  entities?: readonly string[];
  chains: readonly string[];
  inferredChains: readonly string[];
  duplicateOfSdn: boolean;
}

export interface SanctionedAddressListMeta {
  label: string;
  screenLabel: string;
  licence: SanctionedAddressLicence;
  source: string;
  sourceDate: string;
  sha256: string;
  bytes: number;
  addresses: number;
  clauses?: number;
  entries?: number;
  entities?: readonly string[];
  newVsSdn: number;
  duplicatesOfSdn: number;
}

export interface SanctionedAddressIndexMeta {
  schemaVersion: number;
  generatedBy: string;
  readDate: string;
  lists: {
    "ofac-sdn": SanctionedAddressListMeta;
    "eu-fsf-consolidated": SanctionedAddressListMeta;
    "uk-sanctions-list": SanctionedAddressListMeta;
  };
  un: {
    label: string;
    source: string;
    sourceDate: string;
    sha256: string;
    bytes: number;
    addresses: number;
    note: string;
  };
  totals: {
    addresses: number;
    distinctAddresses: number;
    newVsSdn: number;
    euAddresses: number;
    euNewVsSdn: number;
    ukAddresses: number;
    ukNewVsSdn: number;
    unAddresses: number;
  };
  licenceNote: string;
  correction: { claim: string; verified: string; text: string };
  rebuildGuard?: {
    dedupeKey: string;
    rows: number;
    removed: number;
    counts: {
      total: number;
      distinctAddresses: number;
      byList: {
        [list: string]: { rows: number; distinctAddresses: number; prefixes: readonly string[] };
      };
    };
    dates: { [list: string]: string | null };
    prefixes: readonly string[];
    newPrefixes: readonly string[];
    baseline: { readDate: string | null } | null;
    notes: readonly string[];
  };
}

export const SANCTIONED_ADDRESS_INDEX: readonly SanctionedAddressEntry[] = [
${entries.map((entry) => `  ${JSON.stringify(entry)},`).join("\n")}
];

export const SANCTIONED_ADDRESS_INDEX_META: SanctionedAddressIndexMeta = ${JSON.stringify(meta, null, 2)};
`;
}

/* ---------------------------------------------------------------------------------------------------------------- */
/* loading (live or offline)                                                                                         */
/* ---------------------------------------------------------------------------------------------------------------- */

function option(args, name) {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : null;
}

/**
 * Fetch one list without throwing: the guard needs the status, the byte length and the error so it
 * can refuse with a line that names the list (R953's failed/truncated-fetch check, #2117).
 */
async function fetchBytes(url) {
  try {
    const response = await fetch(url, {
      redirect: "follow",
      headers: { "user-agent": "paystage-sanctioned-address-index/1.0 (+https://paystage.xyz)" },
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    if (!response.ok) {
      return {
        status: response.status,
        bytes: null,
        lastModified: null,
        error: `HTTP ${response.status}`,
      };
    }
    return {
      status: response.status,
      bytes: Buffer.from(await response.arrayBuffer()),
      lastModified: response.headers.get("last-modified"),
      error: null,
    };
  } catch (error) {
    const timedOut = error?.name === "TimeoutError" || error?.name === "AbortError";
    return {
      status: null,
      bytes: null,
      lastModified: null,
      error: timedOut ? "timed out" : String(error?.message ?? error),
    };
  }
}

function sourceRecord({ id, url, readDate, raw, sourceDate }) {
  if (!sourceDate || !/^\d{4}-\d{2}-\d{2}$/.test(sourceDate)) {
    throw new Error(`could not read a ${id} source date (got ${JSON.stringify(sourceDate)})`);
  }
  return {
    url,
    sourceDate,
    readDate,
    sha256: sha256(raw),
    bytes: raw.length,
  };
}

/**
 * Read the four lists (live fetch or an offline directory) and render the module. Exported for tests; the CLI
 * below is the only writer.
 */
export async function buildFromSources({
  offlineDir = null,
  readDate = new Date().toISOString().slice(0, 10),
  indexPath = DEFAULT_OUT,
  baseline = undefined,
} = {}) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(readDate)) throw new Error(`invalid --read-date ${readDate}`);

  // #2117: read the committed baseline BEFORE any source is fetched. A missing index is a fresh
  // build: the count-drop and list-date checks are skipped, and the meta says so.
  const indexBaseline = baseline === undefined ? readIndexBaseline({ indexPath }) : baseline;

  const offlineConfig = offlineDir && existsSync(join(offlineDir, "sources.json"))
    ? JSON.parse(readFileSync(join(offlineDir, "sources.json"), "utf8"))
    : {};
  const readOffline = (id, defaultFile) => {
    const config = offlineConfig[id] ?? {};
    const name = config.file ?? defaultFile;
    const file = join(offlineDir, name);
    if (!existsSync(file)) {
      return { status: null, bytes: null, lastModified: null, error: `missing offline source ${name}` };
    }
    let bytes;
    try {
      bytes = readFileSync(file);
    } catch {
      return { status: null, bytes: null, lastModified: null, error: `unreadable offline source ${name}` };
    }
    if (bytes.length === 0) {
      return { status: 200, bytes, lastModified: null, error: `empty offline source ${name}` };
    }
    return { status: 200, bytes, lastModified: null, error: null };
  };
  const offlineDate = (id) => offlineConfig[id]?.sourceDate ?? null;

  const sourceResults = offlineDir
    ? {
        "ofac-sdn": readOffline("ofac-sdn", "sdn.csv"),
        "eu-fsf-consolidated": readOffline("eu-fsf-consolidated", "eu-fsf.xml"),
        "uk-sanctions-list": readOffline("uk-sanctions-list", "uk.csv"),
        "un-consolidated": readOffline("un-consolidated", "un.xml"),
      }
    : Object.fromEntries(
        await Promise.all([
          fetchBytes(SDN_CSV_URL).then((result) => ["ofac-sdn", result]),
          fetchBytes(EU_XML_URL).then((result) => ["eu-fsf-consolidated", result]),
          fetchBytes(UK_CSV_URL).then((result) => ["uk-sanctions-list", result]),
          fetchBytes(UN_XML_URL).then((result) => ["un-consolidated", result]),
        ]),
      );

  const sourceOk = (id) => sourceResults[id]?.error == null && sourceResults[id]?.bytes != null;
  const textFor = (id) => (sourceOk(id) ? sourceResults[id].bytes.toString("utf8") : null);
  const sdnText = textFor("ofac-sdn");
  const euText = textFor("eu-fsf-consolidated");
  const ukText = textFor("uk-sanctions-list");
  const unText = textFor("un-consolidated");

  // Each parser is wrapped so a format failure becomes an incomplete-file refusal named for the
  // list instead of a generic crash. The guard sees the parser error.
  const parseErrors = {};
  let ofac = { entries: [], clauses: 0, entriesWithClauses: 0 };
  let eu = { entries: [] };
  let uk = { entries: [] };
  let unAddresses = [];
  if (sdnText != null) {
    try {
      ofac = parseOfacAddresses(sdnText);
    } catch (error) {
      parseErrors["ofac-sdn"] = String(error?.message ?? error);
    }
  }
  if (euText != null) {
    try {
      eu = parseEuAddresses(euText);
    } catch (error) {
      parseErrors["eu-fsf-consolidated"] = String(error?.message ?? error);
    }
  }
  if (ukText != null) {
    try {
      uk = parseUkAddresses(ukText);
    } catch (error) {
      parseErrors["uk-sanctions-list"] = String(error?.message ?? error);
    }
  }
  if (unText != null) {
    try {
      unAddresses = parseUnAddresses(unText);
    } catch (error) {
      parseErrors["un-consolidated"] = String(error?.message ?? error);
    }
  }

  const sdnDate = sourceOk("ofac-sdn")
    ? offlineDate("ofac-sdn") ??
      (sourceResults["ofac-sdn"].lastModified
        ? new Date(sourceResults["ofac-sdn"].lastModified).toISOString().slice(0, 10)
        : null)
    : offlineDate("ofac-sdn") ?? null;
  const euDate = sourceOk("eu-fsf-consolidated")
    ? offlineDate("eu-fsf-consolidated") ?? parseEuGenerationDate(euText)
    : offlineDate("eu-fsf-consolidated") ?? null;
  const ukDate = sourceOk("uk-sanctions-list")
    ? offlineDate("uk-sanctions-list") ?? parseUkReportDate(ukText)
    : offlineDate("uk-sanctions-list") ?? null;
  const unDate = sourceOk("un-consolidated")
    ? offlineDate("un-consolidated") ?? parseUnDate(unText)
    : offlineDate("un-consolidated") ?? null;

  const rowsFor = (id, entries) =>
    entries.flatMap((entry) => {
      const prefixes = Array.isArray(entry.chains) && entry.chains.length > 0 ? entry.chains : [""];
      return prefixes.map((prefix) => ({ list: id, address: entry.address, prefix }));
    });
  const sdnRows = rowsFor("ofac-sdn", ofac.entries);
  const euRows = rowsFor("eu-fsf-consolidated", eu.entries);
  const ukRows = rowsFor("uk-sanctions-list", uk.entries);
  const unRows = unAddresses.map((address) => ({ list: "un-consolidated", address, prefix: "" }));

  // The guard baseline is the committed meta, with the UN source added under the same lists shape.
  const guardBaseline = indexBaseline
    ? {
        ...indexBaseline,
        lists: {
          ...(indexBaseline.lists ?? {}),
          ...(indexBaseline.un
            ? {
                "un-consolidated": {
                  addresses: indexBaseline.un.addresses ?? null,
                  sourceDate: indexBaseline.un.sourceDate ?? null,
                  bytes: indexBaseline.un.bytes ?? null,
                },
              }
            : {}),
        },
      }
    : null;

  const guardList = ({ id, text, parsed, sourceDate, rows }) => {
    const result = sourceResults[id];
    return {
      id,
      fetched: result?.error == null && result?.bytes != null,
      status: result?.status ?? null,
      fetchError: result?.error ?? null,
      bytes: result?.bytes?.length ?? 0,
      expectedBytes: guardBaseline?.lists?.[id]?.bytes ?? null,
      text,
      parsed,
      sourceDate,
      rows,
      parseError: parseErrors[id] ?? null,
    };
  };
  const guardLists = [
    guardList({
      id: "ofac-sdn",
      text: sdnText,
      parsed: { addresses: ofac.entries.length, clauses: ofac.clauses, entries: ofac.entriesWithClauses },
      sourceDate: sdnDate,
      rows: sdnRows,
    }),
    guardList({
      id: "eu-fsf-consolidated",
      text: euText,
      parsed: { addresses: eu.entries.length },
      sourceDate: euDate,
      rows: euRows,
    }),
    guardList({
      id: "uk-sanctions-list",
      text: ukText,
      parsed: { addresses: uk.entries.length },
      sourceDate: ukDate,
      rows: ukRows,
    }),
    guardList({
      id: "un-consolidated",
      text: unText,
      parsed: { addresses: unAddresses.length },
      sourceDate: unDate,
      rows: unRows,
    }),
  ];

  // #2117: refuse before buildAddressIndex and before main() can write the live index.
  const evaluation = evaluateAddressRebuild({ lists: guardLists, baseline: guardBaseline });
  if (!evaluation.ok) throw new AddressRebuildRefusal(evaluation.refusals);

  if (!sdnDate) throw new Error("could not read the OFAC SDN Last-Modified date and no offline sourceDate was given");
  const sources = {
    "ofac-sdn": sourceRecord({ id: "ofac-sdn", url: SDN_CSV_URL, readDate, raw: sourceResults["ofac-sdn"].bytes, sourceDate: sdnDate }),
    "eu-fsf-consolidated": sourceRecord({ id: "eu-fsf-consolidated", url: EU_XML_URL, readDate, raw: sourceResults["eu-fsf-consolidated"].bytes, sourceDate: euDate }),
    "uk-sanctions-list": sourceRecord({ id: "uk-sanctions-list", url: UK_CSV_URL, readDate, raw: sourceResults["uk-sanctions-list"].bytes, sourceDate: ukDate }),
    "un-consolidated": sourceRecord({ id: "un-consolidated", url: UN_XML_URL, readDate, raw: sourceResults["un-consolidated"].bytes, sourceDate: unDate }),
  };

  // Dedupe on (list, normaliseAddress(address), prefix). Per-list provenance is preserved.
  const dedupe = dedupeAddressRows([...sdnRows, ...euRows, ...ukRows]);
  const newPrefixes = dedupe.prefixes.filter((prefix) => prefix && !KNOWN_PREFIXES.includes(prefix));
  const notes = [];
  if (!indexBaseline) {
    notes.push("no committed index baseline: count-drop and list-date checks skipped (fresh build)");
  }

  const built = buildAddressIndex({
    ofac,
    eu,
    uk,
    un: { addresses: unAddresses, note: unWalletNote(unText ?? "") },
    sources,
    readDate,
  });
  const rebuildGuard = {
    dedupeKey: "(list, address, prefix)",
    rows: dedupe.rows.length,
    removed: dedupe.removed,
    counts: dedupe.counts,
    dates: {
      "ofac-sdn": sdnDate,
      "eu-fsf-consolidated": euDate,
      "uk-sanctions-list": ukDate,
      "un-consolidated": unDate,
    },
    prefixes: dedupe.prefixes,
    newPrefixes,
    baseline: indexBaseline ? { readDate: indexBaseline.readDate ?? null } : null,
    notes,
  };
  built.meta.rebuildGuard = rebuildGuard;
  const text = renderAddressIndexModule(built);
  return {
    ...built,
    text,
    sources,
    ofac,
    eu,
    uk,
    un: { addresses: unAddresses },
    dedupe,
    rebuildGuard,
    guard: evaluation,
  };
}

/* ---------------------------------------------------------------------------------------------------------------- */
/* CLI                                                                                                               */
/* ---------------------------------------------------------------------------------------------------------------- */

async function main() {
  const args = process.argv.slice(2);
  const offlineDir = option(args, "--offline-dir") ? resolve(option(args, "--offline-dir")) : null;
  const out = option(args, "--out") ? resolve(option(args, "--out")) : DEFAULT_OUT;
  const readDate = option(args, "--read-date") ?? new Date().toISOString().slice(0, 10);
  const result = await buildFromSources({ offlineDir, readDate });
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, result.text);
  const eu = result.meta.lists["eu-fsf-consolidated"];
  const uk = result.meta.lists["uk-sanctions-list"];
  console.log(
    `sanctioned-address-index: OFAC ${result.meta.lists["ofac-sdn"].addresses} distinct (${result.meta.lists["ofac-sdn"].clauses} clauses); ` +
      `EU ${eu.addresses} (${eu.newVsSdn} new, ${eu.duplicatesOfSdn} in SDN); UK ${uk.addresses} (${uk.newVsSdn} new, ${uk.duplicatesOfSdn} in SDN); UN ${result.meta.un.addresses}`,
  );
  console.log(`  wrote ${out}`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  main().catch((error) => {
    if (error instanceof AddressRebuildRefusal || error?.name === "AddressRebuildRefusal") {
      console.error(error.message);
      process.exit(3);
    }
    console.error(`sanctioned-address-index: ${error?.stack ?? error}`);
    process.exit(2);
  });
}
