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
 *   node scripts/build-sanctioned-address-index.mjs --join-fr
 *
 * `--join-fr` (#2127, #2136) refreshes the two Federal Register joins. It joins removed rows
 * (listedUntil set) to the notice that removed them, writing
 * docs/state/sanctions/removed-address-notices.json, and joins OFAC address gains (a present
 * address whose entity has another present address listed earlier) to the notice that announced
 * them, writing docs/state/sanctions/listed-from-notices.json and setting listedFrom from the
 * notice's action date. A gain with no confirming notice keeps the snapshot first-seen and gets
 * listedFromEstimated. Both joins are refused with --offline-dir (they need the live FR API; the
 * committed fixtures are exercised by scripts/join-listed-from-fr.test? and the other script tests).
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
  DEFAULT_NAME_INDEX,
  DEFAULT_OUT as DEFAULT_NOTICES_OUT,
  createLiveFetch,
  joinRemovedEntries,
  loadCurrentNameIndex,
} from "./join-removed-addresses-fr.mjs";
import {
  DEFAULT_LISTED_FROM_OUT,
  LISTED_FROM_RULE,
  applyListedFromToIndex,
  gainedOfacEntries,
  joinListedFromAddresses,
  listedFromNoticeMap,
  renderListedFromOutput,
} from "./lib/fr-listed-from.mjs";
import { applyRemovalKindsToIndex } from "./lib/removal-kind.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const DEFAULT_OUT = join(ROOT, "packages", "preflight", "src", "sanctioned-address-index.ts");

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
/* address correction test (#2132)                                                                                   */
/* ---------------------------------------------------------------------------------------------------------------- */

/**
 * The correction rule, stated once. The SDN silently fixes a typo in place (LIFSHITS, ent 29702: ETH
 * `0xa7e5d5a720f06526557c513402f2e6b5fa20b00` in 2021-01, 39 hex after 0x, → `…b008`, 40 hex, in 2022-01 and
 * today). A set diff calls the short form "removed" and the long form "new"; the same ent_num says it is one
 * address corrected. Before marking an address removed, compare it with the addresses **added to the same
 * ent_num in the same rebuild**:
 *
 *   1. the corrected-to string must be a valid address form (`isAddress`) — the current listing;
 *   2. both strings normalise with `normaliseAddress` (EVM case-insensitive) and are not equal;
 *   3. both are 0x hex forms, or both infer the same chain family (base58/bech32 are case-sensitive);
 *   4. they are one edit apart: Levenshtein distance 1 (one inserted, deleted or substituted character).
 *
 * A corrected-from may be an invalid typo form (LIFSHITS's 39-hex string) or a valid address one character away.
 * A near-match on a **different** ent_num is not a correction and the removal stands (SOUTHFRONT ent 31212's BCH
 * `qq3vlash…` has no near-match and its entity is still listed, so it stays removed_no_notice_found). If a removed
 * address has more than one near-match added to the same ent_num, or two removed addresses point at the same new
 * address, the pair is ambiguous and the removal stands. The observation is entity-scoped, not proof of intent:
 * the corrected count is reported separately from removed and never summed with it.
 */
export const ADDRESS_CORRECTION_RULE =
  "Before an address is marked removed, it is compared with addresses added to the same OFAC SDN ent_num in the " +
  "same rebuild. A pair is a correction when the corrected-to string is a valid address form (isAddress), both " +
  "strings normalise with normaliseAddress, they are in the same chain family (both 0x hex for a length difference), " +
  "and they are one edit apart (Levenshtein distance 1: one inserted, deleted or substituted character). The old " +
  "string is recorded as correctedTo on the old row and the current address carries correctedFrom; the correction " +
  "is dated by correctedOn = the read date of the rebuild that saw it. A near-match on a different ent_num, or an " +
  "ambiguous near-match (two candidates), is not a correction. It is an entity-scoped observation, not proof of " +
  "intent; corrected is reported separately from removed and never summed with it.";

/** Compare two address forms with one insertion, deletion or substitution; false for equal strings. */
function oneEditApart(a, b) {
  if (a === b) return false;
  if (Math.abs(a.length - b.length) > 1) return false;
  if (a.length === b.length) {
    let differences = 0;
    for (let i = 0; i < a.length; i += 1) {
      if (a[i] !== b[i]) {
        differences += 1;
        if (differences > 1) return false;
      }
    }
    return differences === 1;
  }
  const longer = a.length > b.length ? a : b;
  const shorter = a.length > b.length ? b : a;
  let i = 0;
  let j = 0;
  let skipped = 0;
  while (i < longer.length && j < shorter.length) {
    if (longer[i] === shorter[j]) {
      i += 1;
      j += 1;
    } else {
      skipped += 1;
      if (skipped > 1) return false;
      i += 1;
    }
  }
  return skipped + (longer.length - i) <= 1 && j === shorter.length;
}

/** EVM 0x strings compare case-insensitively; base58 and bech32 stay as printed. */
function comparableAddress(value) {
  const normalised = normaliseAddress(value);
  return /^0x/i.test(normalised) ? normalised.toLowerCase() : normalised;
}

/**
 * Is `newAddress` a one-character correction of `oldAddress`? The full rule is `ADDRESS_CORRECTION_RULE`.
 * `newAddress` must be a valid address form; `oldAddress` may be an invalid typo (LIFSHITS's 39-hex) or another
 * valid address one edit away. The same chain family is required.
 */
export function isNearMatch(oldAddress, newAddress) {
  const oldValue = comparableAddress(oldAddress);
  const newValue = comparableAddress(newAddress);
  if (!oldValue || !newValue || oldValue === newValue) return false;
  if (!isAddress(newValue)) return false;
  const oldHex = /^0x[0-9a-f]+$/i.test(oldValue);
  const newHex = /^0x[0-9a-f]+$/i.test(newValue);
  const oldFamily = inferChain(oldValue);
  const newFamily = inferChain(newValue);
  const sameFamily = (oldHex && newHex) || (oldFamily !== "unknown" && oldFamily === newFamily);
  if (!sameFamily) return false;
  return oneEditApart(oldValue, newValue);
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
        group = { address, chains: new Set(), inferredChains: new Set(), entities: new Set(), entNums: new Set() };
        groups.set(address, group);
      }
      group.chains.add(prefix);
      for (const family of inferChainsFor(address)) group.inferredChains.add(family);
      group.entities.add(name);
      // #2132: the SDN ent_num is the entity anchor a correction is scoped to (LIFSHITS ent 29702,
      // SOUTHFRONT ent 31212). One printed address may appear under several ent_nums; keep all.
      group.entNums.add(entNum);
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
      entNums: uniqueSorted([...group.entNums]),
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
    // #2132: the SDN ent_num is the entity anchor a correction is scoped to; kept on the generated row so
    // the next rebuild can compare a removed address with an address added to the same ent_num.
    ...(list === "ofac-sdn" && entry.entNums?.length ? { entNums: uniqueSorted(entry.entNums) } : {}),
  }));
}

/** Oldest snapshot date we can verify for an address, and the baseline that supplies it (#2122). */
export const HISTORY_BASELINE_PATH = join(
  ROOT,
  "scripts",
  "fixtures",
  "sanctioned-address-history",
  "sdn-2024-01-01.baseline.json",
);

/**
 * The removal-date rule, stated once so the generated data and every reader use the same words. The SDN file carries
 * no removal date: a row simply disappears. `listedUntil` is the last snapshot the address was verified present;
 * `removedAsOf` is the read date of the rebuild that first saw it absent. A Federal Register notice is evidence
 * attached where one was found, never used to invent a removal date where none exists.
 */
export const REMOVAL_DATE_RULE =
  "listedFrom is the first snapshot (list, address, prefix) was seen in, except for an address gained on an " +
  "already-listed OFAC SDN entity: when the address is confirmed in a Federal Register notice's text, listedFrom is " +
  "that notice's action date (and listedFromEstimated marks a snapshot first-seen where no notice confirms it). " +
  "listedUntil is the last snapshot it was seen in (null while the latest read still lists it). A removal is dated " +
  "by removedAsOf, the read date of the rebuild that first saw the address absent — the SDN file itself carries no " +
  "removal date. A Federal Register OFAC notice is attached as evidence where one exists; where none was found, " +
  "notice is null and removedWithoutNotice is true. An address that returns to a list clears listedUntil and keeps " +
  "listedFrom.";

function historyKey(list, address, prefix) {
  return `${list}|${address}|${prefix}`;
}

function minDate(values) {
  const sorted = values.filter(Boolean).sort();
  return sorted[0] ?? null;
}

function maxDate(values) {
  const sorted = values.filter(Boolean).sort();
  return sorted[sorted.length - 1] ?? null;
}

/** Expand one index entry into its per-prefix history rows; older entries without history fall back to their date. */
function prefixHistoryFromEntry(entry, fallbackFrom, fallbackUntil) {
  const chains = entry.chains && entry.chains.length ? entry.chains : [""];
  const existing = entry.prefixHistory ?? [];
  return chains.map((prefix) => {
    const prior = existing.find((row) => row.prefix === prefix);
    return {
      prefix,
      listedFrom: prior?.listedFrom ?? entry.listedFrom ?? fallbackFrom,
      listedUntil: prior?.listedUntil ?? entry.listedUntil ?? fallbackUntil,
    };
  });
}

/**
 * Parse the generated module back into `{ entries, meta }` so a rebuild can diff against the committed index.
 * The module is generated JSON-per-line, so this is a reader, not a TS parser.
 */
export function parseAddressIndexModule(text) {
  const entriesMarker = "export const SANCTIONED_ADDRESS_INDEX: readonly SanctionedAddressEntry[] = ";
  const metaMarker = "export const SANCTIONED_ADDRESS_INDEX_META: SanctionedAddressIndexMeta = ";
  const entriesStart = text.indexOf(entriesMarker);
  const metaStart = text.indexOf(metaMarker);
  if (entriesStart < 0 || metaStart < 0) throw new Error("not a generated sanctioned-address-index module");
  const entriesText = text.slice(entriesStart + entriesMarker.length, metaStart).trim();
  if (!entriesText.endsWith(";")) throw new Error("the generated entries array is not terminated by a semicolon");
  // The generator prints one JSON line per entry with a trailing comma; JSON has no trailing comma, so drop it.
  const entries = JSON.parse(entriesText.slice(0, -1).replace(/,\s*\]$/, "]"));
  const metaText = text.slice(metaStart + metaMarker.length).trim();
  if (!metaText.endsWith(";")) throw new Error("the generated meta object is not terminated by a semicolon");
  const meta = JSON.parse(metaText.slice(0, -1));
  return { entries, meta };
}

/** Load the committed 2024-01-01 baseline used to seed history and mark the 13 addresses removed since then. */
export function loadHistoryBaseline(path = HISTORY_BASELINE_PATH) {
  const raw = JSON.parse(readFileSync(path, "utf8"));
  return {
    date: raw.date,
    dateNote: raw.dateNote ?? null,
    snapshot: raw.snapshot ?? null,
    removalNotices: raw.removalNotices ?? {},
    removalNoticeGaps: raw.removalNoticeGaps ?? {},
    entries: (raw.sdn ?? []).map((entry) => ({ ...entry, list: entry.list ?? "ofac-sdn" })),
  };
}

/**
 * Read the #2127 join output (`docs/state/sanctions/removed-address-notices.json`) as a map keyed by
 * address, so the #2130 classifier can use the notice wording and entity role recorded there. A
 * missing file is not an error: the classifier then falls back to the notice fields the index has.
 */
export function loadRemovedNoticeMeta(path = DEFAULT_NOTICES_OUT) {
  if (!existsSync(path)) return null;
  let data;
  try {
    data = JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    throw new Error(`removed-address-notices is not readable JSON: ${path} (${error?.message ?? error})`);
  }
  const map = {};
  for (const record of Array.isArray(data?.addresses) ? data.addresses : []) {
    if (!record || typeof record.address !== "string") continue;
    map[searchKey(record.address)] = record;
    map[record.address] = record;
  }
  return map;
}

/**
 * Combine the parsed lists into the labelled index and its manifest. The SDN set is the OFAC CSV address
 * set (514 distinct on 2026-12-27); EU/UK entries are flagged duplicates of it, never merged into it.
 * With `previous`/`baseline`, history (#2122) is carried forward and rows that left a list are kept, marked removed:
 * present totals are unchanged and removed rows are counted separately in `meta.removed`.
 */
export function buildAddressIndex({
  ofac,
  eu,
  uk,
  un,
  sources,
  readDate,
  /** `{ entries, meta }` from a previous/committed index; the new parse is diffed against it. */
  previous = null,
  /** The committed historical baseline (2024-01-01 SDN): seeds listedFrom and the first removals. */
  baseline = null,
  /** Today's sanctions name records (`docs/state/sanctions/index.json`) for the #2130 current status. */
  currentNameRecords = [],
  /** The OFAC SDN sourceDate of the name index the status was looked up in. */
  currentStatusAsOf = null,
  /** #2127 join records keyed by address; supplies the notice wording/entity role when present. */
  noticeMetaByAddress = null,
  /** #2136 join records keyed by address; a gained OFAC address gets the notice action date or the estimated flag. */
  listedFromNotices = null,
}) {
  if (ofac.entries.length === 0) throw new Error("OFAC SDN CSV parsed zero Digital Currency Address clauses");
  if (eu.entries.length === 0) throw new Error("EU FSF XML parsed zero wallet addresses");
  if (uk.entries.length === 0) throw new Error("UK Sanctions List CSV parsed zero Digital Currency Address clauses");
  if (un.addresses.length > 0) {
    throw new Error(`UN consolidated XML now carries ${un.addresses.length} address(es); extend the index before shipping`);
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(readDate ?? "")) throw new Error(`invalid read date ${JSON.stringify(readDate)}`);

  const sdnKeys = new Set(ofac.entries.map((entry) => searchKey(entry.address)));
  const parsedPresent = [
    ...withList(ofac.entries, "ofac-sdn", sources["ofac-sdn"].url, readDate, sdnKeys),
    ...withList(eu.entries, "eu-fsf-consolidated", sources["eu-fsf-consolidated"].url, readDate, sdnKeys),
    ...withList(uk.entries, "uk-sanctions-list", sources["uk-sanctions-list"].url, readDate, sdnKeys),
  ];

  const previousReadDate = previous?.meta?.readDate ?? null;
  const previousByKey = new Map();
  const previousByAddress = new Map();
  for (const entry of previous?.entries ?? []) {
    previousByAddress.set(`${entry.list}|${entry.address}`, entry);
    for (const row of prefixHistoryFromEntry(entry, entry.listedFrom ?? entry.date ?? previousReadDate, entry.listedUntil ?? null)) {
      if (!row.listedFrom) continue;
      previousByKey.set(historyKey(entry.list, entry.address, row.prefix), {
        listedFrom: row.listedFrom,
        listedUntil: row.listedUntil ?? null,
        entry,
      });
    }
  }

  // The baseline is a snapshot of the OFAC SDN at 2024-01-01; it seeds listedFrom for every row in it and supplies
  // the rows that have since disappeared. EU/UK rows were not snapshotted then, so their first known date is the
  // read date they first appear in this repository.
  const baselineEntries = (baseline?.entries ?? []).map((entry) => ({ ...entry, list: entry.list ?? "ofac-sdn" }));
  const baselineByKey = new Map();
  const baselineByAddress = new Map();
  for (const entry of baselineEntries) {
    baselineByAddress.set(`${entry.list}|${entry.address}`, entry);
    const chains = entry.chains && entry.chains.length ? entry.chains : [""];
    for (const prefix of chains) {
      baselineByKey.set(historyKey(entry.list, entry.address, prefix), {
        listedFrom: baseline.date,
        listedUntil: null,
        entry,
      });
    }
  }

  const presentKeys = new Set();
  const presentAddressKeys = new Set();
  const previouslyKnownAddressKeys = new Set([
    ...(previous?.entries ?? []).map((entry) => `${entry.list}|${entry.address}`),
    ...baselineEntries.map((entry) => `${entry.list}|${entry.address}`),
  ]);
  const presentEntries = parsedPresent.map((entry) => {
    const list = entry.list;
    const previousEntry = previousByAddress.get(`${list}|${entry.address}`);
    const baselineEntry = baselineByAddress.get(`${list}|${entry.address}`);
    const previousPrefixes = previousEntry
      ? (previousEntry.prefixHistory?.map((row) => row.prefix) ?? previousEntry.chains ?? [])
      : [];
    const baselinePrefixes = baselineEntry ? baselineEntry.chains ?? [] : [];
    const prefixes = uniqueSorted([...(entry.chains ?? []), ...previousPrefixes, ...baselinePrefixes]);
    const prefixHistory = prefixes.map((prefix) => {
      const key = historyKey(list, entry.address, prefix);
      const prior = previousByKey.get(key);
      const base = baselineByKey.get(key);
      const currentlyListed = (entry.chains ?? []).includes(prefix);
      const listedFrom =
        base?.listedFrom ?? prior?.listedFrom ?? previousEntry?.listedFrom ?? previousEntry?.date ?? readDate;
      let listedUntil = null;
      if (!currentlyListed) {
        if (prior) listedUntil = prior.listedUntil ?? previousReadDate ?? readDate;
        else listedUntil = base?.listedUntil ?? baseline?.date ?? readDate;
      }
      return { prefix, listedFrom, listedUntil };
    });
    for (const prefix of entry.chains ?? []) presentKeys.add(historyKey(list, entry.address, prefix));
    presentAddressKeys.add(`${list}|${entry.address}`);
    return {
      ...entry,
      // #2132: the corrected-from pointer travels with the current address across rebuilds.
      ...(previousEntry?.correctedFrom
        ? { correctedFrom: previousEntry.correctedFrom, correctedOn: previousEntry.correctedOn ?? readDate }
        : {}),
      // #2136: a notice date / estimate already attached to this address travels across rebuilds.
      ...(previousEntry?.listedFromSource ? { listedFromSource: previousEntry.listedFromSource } : {}),
      ...(previousEntry?.listedFromNotice ? { listedFromNotice: previousEntry.listedFromNotice } : {}),
      ...(previousEntry?.listedFromEstimated ? { listedFromEstimated: true } : {}),
      listedFrom: minDate(prefixHistory.map((row) => row.listedFrom)) ?? readDate,
      listedUntil: null,
      prefixHistory,
    };
  });

  // #2132: addresses added in this rebuild (absent from the previous index and the baseline), grouped by
  // SDN ent_num. A correction may only pair a removed address with an address added to the same ent_num.
  const addedOfacByEntNum = new Map();
  for (const entry of presentEntries) {
    if (entry.list !== "ofac-sdn") continue;
    if (previouslyKnownAddressKeys.has(`ofac-sdn|${entry.address}`)) continue;
    for (const entNum of entry.entNums ?? []) {
      const group = addedOfacByEntNum.get(entNum);
      if (group) group.push(entry);
      else addedOfacByEntNum.set(entNum, [entry]);
    }
  }

  // Any (list, address, prefix) in the previous index or the baseline that this parse no longer contains has left
  // the list. Keys are grouped by address: if one prefix of an address is still printed, the address is still listed
  // and only the dropped prefix's history ends — the screen's removed state is per address, history is per prefix.
  const removedGroups = new Map();
  for (const map of [previousByKey, baselineByKey]) {
    for (const [key, history] of map) {
      if (presentKeys.has(key)) continue;
      const [list, address, prefix] = key.split("|");
      if (presentAddressKeys.has(`${list}|${address}`)) continue;
      // A corrected alias from a previous rebuild is carried forward below, never re-tested as a removal.
      if (previousByAddress.get(`${list}|${address}`)?.correctedTo) continue;
      const addressKey = `${list}|${address}`;
      let group = removedGroups.get(addressKey);
      if (!group) {
        group = { list, address, prefixes: new Map() };
        removedGroups.set(addressKey, group);
      }
      const prior = previousByKey.get(key);
      const base = baselineByKey.get(key);
      const existing = group.prefixes.get(prefix);
      const listedFrom = base?.listedFrom ?? prior?.listedFrom ?? history?.listedFrom ?? readDate;
      const listedUntil = prior
        ? prior.listedUntil ?? previousReadDate ?? readDate
        : base?.listedUntil ?? baseline?.date ?? readDate;
      if (!existing) {
        group.prefixes.set(prefix, { prefix, listedFrom, listedUntil });
      } else {
        existing.listedFrom = minDate([existing.listedFrom, listedFrom]) ?? listedFrom;
        existing.listedUntil = maxDate([existing.listedUntil, listedUntil]) ?? listedUntil;
      }
    }
  }

  // #2132: pair a removed address with a near-match added to the same ent_num. Exactly one candidate each way;
  // an ambiguous near-match (two removed addresses pointing at one added address, or several candidates for
  // one removed address) stays a removal rather than guessing.
  const correctionProposals = [];
  for (const group of removedGroups.values()) {
    if (group.list !== "ofac-sdn") continue;
    const previousEntry = previousByAddress.get(`${group.list}|${group.address}`);
    const baselineEntry = baselineByAddress.get(`${group.list}|${group.address}`);
    const entNums = uniqueSorted([
      ...(previousEntry?.entNums ?? []),
      ...(baselineEntry?.entNums ?? []),
    ]);
    if (entNums.length === 0) continue;
    const candidates = [];
    const seen = new Set();
    for (const entNum of entNums) {
      for (const added of addedOfacByEntNum.get(entNum) ?? []) {
        if (seen.has(added.address)) continue;
        if (isNearMatch(group.address, added.address)) {
          seen.add(added.address);
          candidates.push(added);
        }
      }
    }
    if (candidates.length === 1) correctionProposals.push({ group, next: candidates[0] });
  }
  const claimsByNew = new Map();
  for (const proposal of correctionProposals) {
    claimsByNew.set(proposal.next.address, (claimsByNew.get(proposal.next.address) ?? 0) + 1);
  }
  const corrections = correctionProposals.filter((proposal) => claimsByNew.get(proposal.next.address) === 1);
  const correctionByOld = new Map(
    corrections.map((proposal) => [`${proposal.group.list}|${proposal.group.address}`, proposal]),
  );
  const correctedFromByNew = new Map(
    corrections.map((proposal) => [`ofac-sdn|${proposal.next.address}`, proposal.group.address]),
  );

  const removedEntries = [];
  const correctedEntries = [];
  for (const group of removedGroups.values()) {
    const { list, address } = group;
    const previousEntry = previousByAddress.get(`${list}|${address}`);
    const baselineEntry = baselineByAddress.get(`${list}|${address}`);
    const entNums = uniqueSorted([
      ...(previousEntry?.entNums ?? []),
      ...(baselineEntry?.entNums ?? []),
    ]);
    const prefixHistory = [...group.prefixes.values()].sort((a, b) => compareText(a.prefix, b.prefix));
    const listedFrom = minDate(prefixHistory.map((row) => row.listedFrom)) ?? readDate;
    const listedUntil = maxDate(prefixHistory.map((row) => row.listedUntil)) ?? previousReadDate ?? readDate;
    const entity = previousEntry?.entity ?? baselineEntry?.entity ?? null;
    const notice = previousEntry?.notice ?? (entity ? baseline?.removalNotices?.[entity] ?? null : null);
    const chains = prefixHistory.map((row) => row.prefix);
    const baseRow = {
      address,
      list,
      licence: LISTS[list].licence,
      source: sources[list].url,
      // `date` is the last read date at which the address was verified present, not the rebuild that saw it gone.
      date: listedUntil,
      entity,
      chains,
      inferredChains: uniqueSorted([
        ...(previousEntry?.inferredChains ?? []),
        ...(baselineEntry?.inferredChains ?? []),
        ...inferChainsFor(address),
      ]),
      duplicateOfSdn: list === "ofac-sdn" ? false : sdnKeys.has(searchKey(address)),
      listedFrom,
      listedUntil,
      prefixHistory,
      ...(entNums.length ? { entNums } : {}),
      // #2136: keep the notice/estimate source attached to the date if the address left the list later.
      ...(previousEntry?.listedFromSource ? { listedFromSource: previousEntry.listedFromSource } : {}),
      ...(previousEntry?.listedFromNotice ? { listedFromNotice: previousEntry.listedFromNotice } : {}),
      ...(previousEntry?.listedFromEstimated ? { listedFromEstimated: true } : {}),
    };
    const correction = correctionByOld.get(`${list}|${address}`);
    if (correction) {
      // The old typo string is a corrected alias, not a removal: no removedAsOf, notice or removal kind.
      correctedEntries.push({
        ...baseRow,
        correctedTo: correction.next.address,
        correctedOn: readDate,
      });
      continue;
    }
    removedEntries.push({
      ...baseRow,
      removedAsOf: previousEntry?.removedAsOf ?? readDate,
      notice: notice ?? null,
      removedWithoutNotice: !notice,
    });
  }

  // Corrected aliases from earlier rebuilds are carried forward unchanged. If the old string returns to the
  // list it is a present row instead (the alias is dropped, not duplicated).
  for (const entry of previous?.entries ?? []) {
    if (!entry.correctedTo) continue;
    if (presentAddressKeys.has(`${entry.list}|${entry.address}`)) continue;
    correctedEntries.push({ ...entry });
  }

  // A correction points at the current address from the old row; the current row names what it replaced.
  const presentEntriesWithCorrections = presentEntries.map((entry) => {
    const oldAddress = entry.list === "ofac-sdn" ? correctedFromByNew.get(`ofac-sdn|${entry.address}`) : null;
    if (!oldAddress) return entry;
    return { ...entry, correctedFrom: oldAddress, correctedOn: readDate };
  });

  const entries = [...presentEntriesWithCorrections, ...removedEntries, ...correctedEntries].sort(
    (a, b) =>
      LIST_ORDER.indexOf(a.list) - LIST_ORDER.indexOf(b.list) ||
      compareText(a.address.toLowerCase(), b.address.toLowerCase()) ||
      compareText(a.address, b.address) ||
      compareText(String(a.listedUntil ?? ""), String(b.listedUntil ?? "")),
  );

  const perList = (list) => presentEntries.filter((entry) => entry.list === list);
  const euEntries = perList("eu-fsf-consolidated");
  const ukEntries = perList("uk-sanctions-list");
  const euDuplicates = euEntries.filter((entry) => entry.duplicateOfSdn).length;
  const ukDuplicates = ukEntries.filter((entry) => entry.duplicateOfSdn).length;
  const allKeys = new Set(presentEntries.map((entry) => searchKey(entry.address)));
  const meta = {
    schemaVersion: 2,
    generatedBy: "scripts/build-sanctioned-address-index.mjs",
    readDate,
    /** The snapshot date every answer from this index carries (#2122). Same value as readDate. */
    asOf: readDate,
    /** Removed addresses kept in the index. Present totals below exclude them. */
    removed: removedEntries.length,
    removedSince: baseline?.date ?? (removedEntries.length ? minDate(removedEntries.map((entry) => entry.listedUntil)) : null),
    removedWithNotice: removedEntries.filter((entry) => entry.notice).length,
    removedWithoutNotice: removedEntries.filter((entry) => !entry.notice).length,
    /** #2132: old typo strings corrected to a current address on the same ent_num. Never added to `removed`. */
    corrected: correctedEntries.length,
    /** #2132: the correction rule, stated for every reader of the generated data. */
    correctionRule: ADDRESS_CORRECTION_RULE,
    /** #2136: gained OFAC addresses whose listedFrom is a confirmed FR notice action date. */
    listedFromFromNotice: 0,
    /** #2136: gained OFAC addresses with no confirming notice; their listedFrom is the snapshot first-seen estimate. */
    listedFromEstimated: 0,
    /** #2136: the listed_from rule, stated once. */
    listedFromRule: LISTED_FROM_RULE,
    history: {
      rule: REMOVAL_DATE_RULE,
      baseline: baseline
        ? {
            date: baseline.date,
            dateNote: baseline.dateNote ?? null,
            requestedDate: baseline.snapshot?.requestedDate ?? baseline.date,
            capturedAt: baseline.snapshot?.capturedAt ?? null,
            url: baseline.snapshot?.requestedUrl ?? null,
            redirectedTo: baseline.snapshot?.redirectedTo ?? null,
            sha256: baseline.snapshot?.sha256 ?? null,
            sha256Decompressed: baseline.snapshot?.sha256Decompressed ?? null,
            bytes: baseline.snapshot?.bytes ?? null,
            bytesDecompressed: baseline.snapshot?.bytesDecompressed ?? null,
            clauses: baseline.snapshot?.clauses ?? null,
            addresses: baseline.snapshot?.addresses ?? baselineEntries.length,
            entries: baseline.snapshot?.entries ?? null,
            note: baseline.snapshot?.note ?? null,
          }
        : null,
    },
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
      addresses: presentEntries.length,
      distinctAddresses: allKeys.size,
      newVsSdn: presentEntries.filter((entry) => entry.duplicateOfSdn === false && entry.list !== "ofac-sdn").length,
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
  const enriched = applyRemovalKindsToIndex({
    entries,
    meta,
    currentNameRecords,
    currentStatusAsOf,
    noticeMetaByAddress,
  });
  // #2136: apply the listed-from notice join (or carry an earlier join's fields) and count them.
  const withListedFrom = applyListedFromToIndex({
    entries: enriched.entries,
    meta: enriched.meta,
    listedFromNotices,
  });
  return { entries: withListedFrom.entries, meta: withListedFrom.meta };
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
  const baseline = meta.history?.baseline ?? null;
  const baselineLines = baseline
    ? ` * Baseline (#2122): the Wayback OFAC SDN snapshot requested for ${baseline.requestedDate}\n` +
      ` *   ${baseline.url}\n` +
      ` *   served capture ${baseline.capturedAt}; sha256 ${baseline.sha256} (${baseline.bytes} bytes gzip),\n` +
      ` *   decompressed sha256 ${baseline.sha256Decompressed}; ${baseline.addresses} addresses / ${baseline.clauses} clauses.\n` +
      ` *   listedFrom/listedUntil use the request date ${baseline.date} as the snapshot label; the SDN file carries no\n` +
      ` *   date, so listedUntil means "last snapshot verified present", not a removal date.\n`
    : ` * Baseline (#2122): none in this build — no historical snapshot was seeded; listedFrom is the read date each row first appears.\n`;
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
 *   Present rows: ${meta.totals.addresses}; removed rows kept in the index: ${meta.removed}
 *   (with notice ${meta.removedWithNotice}, without notice ${meta.removedWithoutNotice}, since ${meta.removedSince ?? "n/a"}).
 *   Corrected addresses (old typo strings, reported separately and never summed with removed): ${meta.corrected ?? 0}.
 *
 * LICENCE: OFAC SDN is public domain (US gov). EU reuse terms — unverified; UK OGL — unverified.
 * A commercial screen using the EU or UK addresses needs those terms read first. Do not describe an
 * EU or UK address as an OFAC SDN match, and do not merge these rows into the evaluator's OFAC-only
 * EVM set (packages/preflight/src/sanctioned-addresses.ts).
 *
 * HISTORY (#2122): asOf is ${meta.asOf} (the snapshot date every answer carries). listedFrom/listedUntil are stored
 *   per (list, address, prefix) in prefixHistory; the entry's listedFrom/listedUntil summarise the address. A
 *   notice-dated listedFrom (#2136) is carried into the matching prefixHistory rows so the per-prefix dates agree.
 *   listedUntil === null means present on the latest read. A removed row was listed until listedUntil and is
 *   NOT listed as of asOf: the screen says "listed on the OFAC SDN until <listedUntil>; not listed as of <asOf>",
 *   never "sanctioned", and "no match" is not a clearance. A removed row is never silently deleted.
 *   Removals are dated by removedAsOf = first seen absent (the rebuild that noticed it); the SDN carries no
 *   removal date. Where a Federal Register notice exists it is recorded in notice; where none was found,
 *   notice is null and removedWithoutNotice is true. An address that returns clears listedUntil, keeps listedFrom.
 *
 * REMOVAL KIND (#2130): removed rows also carry removalKind, entityName, entityRole, currentStatus,
 *   currentRecordId, removalDate { kind, value } and currentStatusAsOf. \`entity_delisted\` = the FR notice
 *   removed the entity and it is absent from today's name records (TORNADO CASH, action 2025-03-21);
 *   \`address_removed_entity_still_listed\` = the entity is still in today's name records (SEMENOV, Roman,
 *   ofac-sdn:44718); \`removed_no_notice_found\` = no matching notice, dated first_seen_absent (removedAsOf),
 *   never an invented FR date. currentStatus comes from ${meta.removalKinds?.currentStatusSource ?? "docs/state/sanctions/index.json"}
 *   @ ${meta.removalKinds?.currentStatusAsOf ?? "n/a"}. A removed address is never reported as sanctioned.
 *
 * CORRECTIONS (#2132): before an address is marked removed it is compared with addresses added to the same OFAC SDN
 *   ent_num in the same rebuild. A correction is a near-match: both strings normalise, the corrected-to is a valid
 *   address form (isAddress), they are in the same chain family, and they are one edit apart (Levenshtein distance 1
 *   — e.g. LIFSHITS ent 29702's 0x + 39 hex typo corrected to 0x + 40 hex). The old row gets correctedTo/correctedOn
 *   and is excluded from removed; the current row carries correctedFrom. A near-match on a different ent_num is not
 *   a correction, and an ambiguous near-match (two candidates) is left as a removal. The screen answers the old
 *   string "corrected to <new> on <date>" — never "sanctioned", never "never listed". corrected and removed are
 *   reported separately and never summed. It is an entity-scoped observation, not proof of intent.
 *
 * LISTED FROM (#2136): an address gained on an already-listed OFAC SDN entity (a present address whose entity has
 *   another present address listed earlier) gets listedFrom = the Federal Register notice action date when the
 *   address is confirmed in the notice text; listedFromSource is "fr-notice" and listedFromNotice carries
 *   {documentNumber, publicationDate, actionDate}. The action date is the notice's DATES sentence ("This action was
 *   issued on <date>"; the FR JSON has no action_date field). The notice is found by searching the address, or by
 *   searching the entity and reading the notice body when the address search returns 0; the entity alone never sets
 *   a date. The FR search index misses Tron addresses that are in the text (the SDN's truncated
 *   TFwjPScaJRCbSWVAywE1S1WgaU returns 0; 2025-15668 prints the full TFwjPScaJRCbSWVAywE1S1WgaUgSnyYUbD), so the
 *   join reads the body. Where no notice confirms the address, listedFrom stays the snapshot first-seen and
 *   listedFromEstimated is true. Counts in this build: ${meta.listedFromFromNotice ?? 0} from a notice, ${meta.listedFromEstimated ?? 0}
 *   estimated. New-entity designations keep their snapshot first-seen and are not part of this join.
 *
${baselineLines} *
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

export interface SanctionedAddressPrefixHistory {
  /** The chain/prefix printed by the publisher for this address. */
  prefix: string;
  /** First date this (list, address, prefix) was seen in: a snapshot date, or the #2136 FR notice action date. */
  listedFrom: string;
  /** Last snapshot date it was seen in; null while the latest read still prints this prefix. */
  listedUntil: string | null;
}

/** #2136: the Federal Register notice whose action date set listedFrom. */
export interface SanctionedAddressListedFromNotice {
  documentNumber: string;
  publicationDate: string | null;
  actionDate: string;
}

export interface SanctionedAddressNotice {
  documentNumber: string;
  actionDate: string;
  publicationDate: string;
  citation?: string;
  source?: string;
  note?: string;
  /** #2130: the notice block's entity role, when the join recorded it. */
  entityRole?: "entity" | "individual" | null;
  /** #2130: "entity_removed" (part a) or "entry_updated" (part b), when the join recorded it. */
  removalScope?: "entity_removed" | "entry_updated" | null;
}

export type SanctionedAddressRemovalKind =
  | "entity_delisted"
  | "address_removed_entity_still_listed"
  | "removed_no_notice_found";

export type SanctionedAddressEntityRole = "entity" | "individual";

export type SanctionedAddressCurrentStatus = "listed" | "delisted" | "not_found";

export interface SanctionedAddressRemovalDate {
  kind: "action" | "publication" | "first_seen_absent";
  value: string | null;
}

export interface SanctionedAddressEntry {
  address: string;
  list: SanctionedAddressList;
  licence: SanctionedAddressLicence;
  source: string;
  /** For a removed row, the last read date at which the address was verified present. */
  date: string;
  entity: string | null;
  entities?: readonly string[];
  chains: readonly string[];
  inferredChains: readonly string[];
  duplicateOfSdn: boolean;
  /** First date (list, address) was seen in — the earliest over its prefixes; a #2136 notice action date for a gain. */
  listedFrom: string;
  /** #2136: "fr-notice" when listedFrom is a confirmed FR notice action date; "snapshot" when estimated. */
  listedFromSource?: "fr-notice" | "snapshot" | null;
  /** #2136: true when listedFrom is the snapshot first-seen because no FR notice confirmed the address. */
  listedFromEstimated?: boolean;
  /** #2136: the FR notice whose action date set listedFrom, when listedFromSource is "fr-notice". */
  listedFromNotice?: SanctionedAddressListedFromNotice | null;
  /** Last snapshot date the address was verified present; null while it is present on the latest read. */
  listedUntil: string | null;
  /** Read date of the rebuild that first saw the address absent; absent/null while present. */
  removedAsOf?: string | null;
  /** Per (list, address, prefix) history, required so a chain change cannot hide when a prefix left. */
  prefixHistory: readonly SanctionedAddressPrefixHistory[];
  /** Federal Register notice evidence attached to a removal where one exists; null where none was found. */
  notice?: SanctionedAddressNotice | null;
  /** True only for a removed row with no Federal Register notice: the removal is dated by first-seen-absent. */
  removedWithoutNotice?: boolean;
  /** #2130: how the address left the SDN. Null/absent on present rows. */
  removalKind?: SanctionedAddressRemovalKind | null;
  /** #2130: the entity named by the notice/removed row. */
  entityName?: string | null;
  /** #2130: entity or individual, from the notice block or the current name record. */
  entityRole?: SanctionedAddressEntityRole | null;
  /** #2130: whether that entity is in today's name index (listed/delisted/not_found). */
  currentStatus?: SanctionedAddressCurrentStatus | null;
  /** #2130: the current name record id when listed (e.g. ofac-sdn:44718). */
  currentRecordId?: string | null;
  /** #2130: action/publication date when a notice exists; first_seen_absent (removedAsOf) otherwise. */
  removalDate?: SanctionedAddressRemovalDate | null;
  /** #2130: OFAC SDN sourceDate of the name index the current status was looked up in. */
  currentStatusAsOf?: string | null;
  /** #2132: OFAC SDN ent_num(s) this address is printed under; corrections are scoped to the same ent_num. */
  entNums?: readonly string[];
  /** #2132: on a present row, the old typo string this current address replaced. */
  correctedFrom?: string | null;
  /** #2132: on a corrected alias row, the current address the old string corrected to. */
  correctedTo?: string | null;
  /** #2132: read date of the rebuild that recorded the correction. */
  correctedOn?: string | null;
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
  /** The snapshot date every answer from this index carries (#2122). Same value as readDate. */
  asOf: string;
  removed: number;
  removedSince: string | null;
  removedWithNotice: number;
  removedWithoutNotice: number;
  /** #2132: old typo strings corrected to a current address on the same ent_num; never added to removed. */
  corrected: number;
  /** #2132: the correction rule, stated once. */
  correctionRule: string;
  /** #2136: present rows whose listedFrom is a confirmed FR notice action date. */
  listedFromFromNotice: number;
  /** #2136: present rows whose listedFrom is the snapshot first-seen estimate (no confirming notice). */
  listedFromEstimated: number;
  /** #2136: the listed_from rule, stated once. */
  listedFromRule: string;
  /** #2130: removal-kind counts and the date/source of the current-status lookup. */
  removalKinds: {
    currentStatusSource: string;
    currentStatusAsOf: string | null;
    counts: Record<SanctionedAddressRemovalKind, number>;
  };
  history: {
    rule: string;
    baseline: {
      date: string;
      dateNote: string | null;
      requestedDate: string;
      capturedAt: string | null;
      url: string | null;
      redirectedTo: string | null;
      sha256: string | null;
      sha256Decompressed: string | null;
      bytes: number | null;
      bytesDecompressed: number | null;
      clauses: number | null;
      addresses: number;
      entries: number | null;
      note: string | null;
    } | null;
  };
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

async function fetchBytes(url) {
  const response = await fetch(url, {
    redirect: "follow",
    headers: { "user-agent": "paystage-sanctioned-address-index/1.0 (+https://paystage.xyz)" },
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`HTTP ${response.status} ${response.statusText}`.trim());
  return {
    bytes: Buffer.from(await response.arrayBuffer()),
    lastModified: response.headers.get("last-modified"),
  };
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
  previous = null,
  baseline = null,
  currentNameRecords = [],
  currentStatusAsOf = null,
  noticeMetaByAddress = null,
  listedFromNotices = null,
} = {}) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(readDate)) throw new Error(`invalid --read-date ${readDate}`);

  const offlineConfig = offlineDir && existsSync(join(offlineDir, "sources.json"))
    ? JSON.parse(readFileSync(join(offlineDir, "sources.json"), "utf8"))
    : {};
  const readOffline = (id, defaultFile) => {
    const config = offlineConfig[id] ?? {};
    const file = join(offlineDir, config.file ?? defaultFile);
    if (!existsSync(file)) throw new Error(`missing offline source ${file}`);
    return readFileSync(file);
  };
  const offlineDate = (id) => offlineConfig[id]?.sourceDate ?? null;

  let sdnBytes;
  let sdnLastModified = null;
  let euBytes;
  let ukBytes;
  let unBytes;
  if (offlineDir) {
    sdnBytes = readOffline("ofac-sdn", "sdn.csv");
    euBytes = readOffline("eu-fsf-consolidated", "eu-fsf.xml");
    ukBytes = readOffline("uk-sanctions-list", "uk.csv");
    unBytes = readOffline("un-consolidated", "un.xml");
  } else {
    [ { bytes: sdnBytes, lastModified: sdnLastModified }, { bytes: euBytes }, { bytes: ukBytes }, { bytes: unBytes } ] =
      await Promise.all([
        fetchBytes(SDN_CSV_URL),
        fetchBytes(EU_XML_URL),
        fetchBytes(UK_CSV_URL),
        fetchBytes(UN_XML_URL),
      ]);
  }

  const sdnText = sdnBytes.toString("utf8");
  const euText = euBytes.toString("utf8");
  const ukText = ukBytes.toString("utf8");
  const unText = unBytes.toString("utf8");

  const ofac = parseOfacAddresses(sdnText);
  const eu = parseEuAddresses(euText);
  const uk = parseUkAddresses(ukText);
  const unAddresses = parseUnAddresses(unText);
  const sdnDate =
    offlineDate("ofac-sdn") ??
    (sdnLastModified ? new Date(sdnLastModified).toISOString().slice(0, 10) : null);
  if (!sdnDate) throw new Error("could not read the OFAC SDN Last-Modified date and no offline sourceDate was given");
  const euDate = offlineDate("eu-fsf-consolidated") ?? parseEuGenerationDate(euText);
  const ukDate = offlineDate("uk-sanctions-list") ?? parseUkReportDate(ukText);
  const unDate = offlineDate("un-consolidated") ?? parseUnDate(unText);

  const sources = {
    "ofac-sdn": sourceRecord({ id: "ofac-sdn", url: SDN_CSV_URL, readDate, raw: sdnBytes, sourceDate: sdnDate }),
    "eu-fsf-consolidated": sourceRecord({ id: "eu-fsf-consolidated", url: EU_XML_URL, readDate, raw: euBytes, sourceDate: euDate }),
    "uk-sanctions-list": sourceRecord({ id: "uk-sanctions-list", url: UK_CSV_URL, readDate, raw: ukBytes, sourceDate: ukDate }),
    "un-consolidated": sourceRecord({ id: "un-consolidated", url: UN_XML_URL, readDate, raw: unBytes, sourceDate: unDate }),
  };

  const built = buildAddressIndex({
    ofac,
    eu,
    uk,
    un: { addresses: unAddresses, note: unWalletNote(unText) },
    sources,
    readDate,
    previous,
    baseline,
    currentNameRecords,
    currentStatusAsOf,
    noticeMetaByAddress,
    listedFromNotices,
  });
  const text = renderAddressIndexModule(built);
  return { ...built, text, sources, ofac, eu, uk, un: { addresses: unAddresses } };
}

/* ---------------------------------------------------------------------------------------------------------------- */
/* CLI                                                                                                               */
/* ---------------------------------------------------------------------------------------------------------------- */

async function main() {
  const args = process.argv.slice(2);
  const offlineDir = option(args, "--offline-dir") ? resolve(option(args, "--offline-dir")) : null;
  const out = option(args, "--out") ? resolve(option(args, "--out")) : DEFAULT_OUT;
  const readDate = option(args, "--read-date") ?? new Date().toISOString().slice(0, 10);
  const joinFr = args.includes("--join-fr");
  if (joinFr && offlineDir) throw new Error("--join-fr needs the live Federal Register API and cannot be combined with --offline-dir");
  // A rebuild diffs against the index it replaces (by default the file it is about to overwrite), so a removed
  // address is marked and kept rather than silently dropped.
  const previousPath = args.includes("--no-previous")
    ? null
    : option(args, "--previous")
      ? resolve(option(args, "--previous"))
      : out;
  const previous = previousPath && existsSync(previousPath)
    ? parseAddressIndexModule(readFileSync(previousPath, "utf8"))
    : null;
  const baselinePath = args.includes("--no-baseline")
    ? null
    : option(args, "--baseline")
      ? resolve(option(args, "--baseline"))
      : HISTORY_BASELINE_PATH;
  const baseline = baselinePath && existsSync(baselinePath) ? loadHistoryBaseline(baselinePath) : null;
  // #2130: status lookup in today's name index; the removal kind is attached to every removed row.
  const nameIndex = loadCurrentNameIndex(
    option(args, "--name-index") ? resolve(option(args, "--name-index")) : DEFAULT_NAME_INDEX,
  );
  const noticeMetaByAddress = loadRemovedNoticeMeta(
    option(args, "--notices") ? resolve(option(args, "--notices")) : DEFAULT_NOTICES_OUT,
  );
  const result = await buildFromSources({
    offlineDir,
    readDate,
    previous,
    baseline,
    currentNameRecords: nameIndex.records,
    currentStatusAsOf: nameIndex.sourceDate,
    noticeMetaByAddress,
  });
  // #2127: a rebuild that marks removals can join them to the Federal Register notice.
  // #2132: corrected aliases are not removals and must not be searched for a Federal Register notice.
  const removedEntries = (result.entries ?? []).filter(
    (entry) => entry && entry.listedUntil !== null && entry.listedUntil !== undefined && !entry.correctedTo,
  );
  let notices = null;
  let listedFromOutput = null;
  if (joinFr) {
    if (removedEntries.length > 0) {
      notices = await joinRemovedEntries({
        entries: removedEntries,
        fetch: createLiveFetch(),
        readDate,
        mode: "live",
        currentNameRecords: nameIndex.records,
        currentStatusAsOf: nameIndex.sourceDate,
      });
      if (notices) {
        // Re-classify with the freshly joined notice facts before rendering the module.
        const liveMetaByAddress = {};
        for (const record of notices.addresses ?? []) {
          if (!record || typeof record.address !== "string") continue;
          liveMetaByAddress[searchKey(record.address)] = record;
          liveMetaByAddress[record.address] = record;
        }
        const reclassified = applyRemovalKindsToIndex({
          entries: result.entries,
          meta: result.meta,
          currentNameRecords: nameIndex.records,
          currentStatusAsOf: nameIndex.sourceDate,
          noticeMetaByAddress: liveMetaByAddress,
        });
        result.entries = reclassified.entries;
        result.meta = reclassified.meta;
        result.text = renderAddressIndexModule({ entries: result.entries, meta: result.meta });
      }
    }
    // #2136: an address gained on an already-listed entity gets the notice action date; no notice -> estimate.
    const gained = gainedOfacEntries(result.entries);
    if (gained.length > 0) {
      const records = await joinListedFromAddresses({
        entries: result.entries,
        fetch: createLiveFetch(),
        readDate,
      });
      listedFromOutput = renderListedFromOutput({
        records,
        readDate,
        mode: "live",
        input: { kind: "entries", gains: gained.length },
      });
      const applied = applyListedFromToIndex({
        entries: result.entries,
        meta: result.meta,
        listedFromNotices: listedFromNoticeMap(records),
      });
      result.entries = applied.entries;
      result.meta = applied.meta;
      result.text = renderAddressIndexModule({ entries: result.entries, meta: result.meta });
    }
    if (removedEntries.length === 0 && gained.length === 0) {
      console.log("sanctioned-address-index: --join-fr: no removed rows or gained addresses; skipped the Federal Register joins");
    }
  }
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, result.text);
  const eu = result.meta.lists["eu-fsf-consolidated"];
  const uk = result.meta.lists["uk-sanctions-list"];
  console.log(
    `sanctioned-address-index: OFAC ${result.meta.lists["ofac-sdn"].addresses} distinct (${result.meta.lists["ofac-sdn"].clauses} clauses); ` +
      `EU ${eu.addresses} (${eu.newVsSdn} new, ${eu.duplicatesOfSdn} in SDN); UK ${uk.addresses} (${uk.newVsSdn} new, ${uk.duplicatesOfSdn} in SDN); UN ${result.meta.un.addresses}`,
  );
  console.log(
    `  present ${result.meta.totals.addresses}; removed ${result.meta.removed} since ${result.meta.removedSince ?? "n/a"} ` +
      `(with notice ${result.meta.removedWithNotice}, without notice ${result.meta.removedWithoutNotice}); ` +
      `corrected ${result.meta.corrected ?? 0} (reported separately, not added to removed)`,
  );
  if (result.meta.removalKinds) {
    const counts = result.meta.removalKinds.counts;
    console.log(
      `  removal kinds: ${counts.entity_delisted} entity_delisted, ` +
        `${counts.address_removed_entity_still_listed} address_removed_entity_still_listed, ` +
        `${counts.removed_no_notice_found} removed_no_notice_found (status from ${result.meta.removalKinds.currentStatusSource} @ ${result.meta.removalKinds.currentStatusAsOf ?? "n/a"})`,
    );
  }
  console.log(`  wrote ${out}`);
  if (notices) {
    mkdirSync(dirname(DEFAULT_NOTICES_OUT), { recursive: true });
    writeFileSync(DEFAULT_NOTICES_OUT, `${JSON.stringify(notices, null, 2)}\n`);
    console.log(
      `  wrote ${DEFAULT_NOTICES_OUT} (${notices.counts.withNotice} with notice, ${notices.counts.withoutNotice} first-seen-absent)`,
    );
  }
  if (listedFromOutput) {
    mkdirSync(dirname(DEFAULT_LISTED_FROM_OUT), { recursive: true });
    writeFileSync(DEFAULT_LISTED_FROM_OUT, `${JSON.stringify(listedFromOutput, null, 2)}\n`);
    console.log(
      `  listed from: ${result.meta.listedFromFromNotice} gained addresses dated from a notice, ` +
        `${result.meta.listedFromEstimated} estimated; wrote ${DEFAULT_LISTED_FROM_OUT}`,
    );
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  main().catch((error) => {
    console.error(`sanctioned-address-index: ${error?.stack ?? error}`);
    process.exit(2);
  });
}
