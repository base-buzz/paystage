/**
 * The wallet-address screen: match a crypto address against the OFAC SDN `Digital Currency Address` clauses (#2103).
 *
 * The SDN list has no structured digital-currency column. Each address is a free-text remark clause:
 *
 *   Digital Currency Address - <PREFIX> <ADDRESS>
 *
 * sometimes repeated and sometimes prefixed `alt.`. On the 2026-12-18 SDN.CSV (sha256 067395a4…) the clauses sit
 * on 114 entries and parse to 521 complete addresses across 16 prefixes. The stored snapshot is built by
 * `scripts/build-ofac-addresses.mjs`; serving a paid call reads it and makes no network call.
 *
 * Three facts shape the contract:
 *  - the prefix is printed as the publisher wrote it and is NOT the chain — USDT (43) and USDC (2) are token
 *    tickers over Tron (`T…`) and EVM (`0x…`) addresses, while XBT also carries one `T…` address — so the chain is
 *    inferred from the address form;
 *  - EVM `0x…` addresses compare case-insensitively because the list and a caller's checksummed address differ only
 *    in case; base58 / bech32 addresses compare exactly;
 *  - matching is by address and returns every listing (2 prefix/address pairs and 5 address strings repeat), with
 *    the entry, prefix as printed, inferred chain and snapshot date. There is no score.
 *
 * A missing or empty snapshot fails closed (503), never as "no address match". A no-match wording is scoped to the
 * OFAC SDN digital-currency clauses as of the snapshot date, not a clearance.
 */

export const OFAC_ADDRESSES_HANDLER = "ofac-addresses";
export const OFAC_ADDRESSES_DATASET_ID = "ofac-addresses";
export const OFAC_ADDRESSES_SCHEMA_VERSION = 1 as const;
export const OFAC_ADDRESS_SCOPE = "OFAC SDN digital-currency clauses" as const;
export const OFAC_ADDRESS_MAX_LENGTH = 200;

export type OfacAddressKind = "individual" | "entity" | "vessel" | "aircraft" | "unknown";

export type OfacAddressChain =
  | "evm"
  | "bitcoin"
  | "bitcoin-cash"
  | "bitcoin-gold"
  | "tron"
  | "litecoin"
  | "monero"
  | "dash"
  | "zcash"
  | "dogecoin"
  | "verge"
  | "bnb-beacon-chain"
  | "solana"
  | "unknown";

export interface OfacAddressEntry {
  ent_num: string;
  name: string;
  type: OfacAddressKind;
  programs: string[];
  aliases: string[];
}

export interface OfacAddressClause {
  ent_num: string;
  /** The prefix exactly as printed in the SDN remarks (`XBT`, `USDT`, `USDC`, …). */
  prefix: string;
  /** The address exactly as printed in the SDN remarks. */
  address: string;
}

export interface OfacAddressesSource {
  id: string;
  label: string;
  url: string;
  licence: string;
  sha256: string;
  sourceDate: string;
  listVersion: string;
  bytes: number;
}

export interface OfacAddressesDataset {
  schemaVersion: number;
  dataset: string;
  source: OfacAddressesSource;
  builtAt: string;
  snapshot_date: string;
  counts: { entries: number; clauses: number; prefixes: number };
  entries: OfacAddressEntry[];
  clauses: OfacAddressClause[];
}

/** The stated contract echoed on every answer. No field is a score, confidence or similarity. */
export const OFAC_ADDRESS_MATCH_CONTRACT = {
  handler: OFAC_ADDRESSES_HANDLER,
  data_resident:
    "matches the committed parse of the OFAC SDN Digital Currency Address remarks; it does not fetch SDN.CSV per call",
  query: {
    parameter: "address",
    max_length: OFAC_ADDRESS_MAX_LENGTH,
    comparison:
      "0x-prefixed 40-hex EVM addresses compare case-insensitively; base58 and bech32 addresses compare exactly (case-sensitive)",
    matching: "exact address equality; every listing for the address is returned (same address under several prefixes or entries)",
  },
  prefix:
    "printed as published in the SDN remarks; it is a label, not the chain (USDT and USDC are token tickers over Tron and EVM addresses)",
  chain:
    "inferred from the address form (0x → evm, T… → tron, 1/3/bc1 → bitcoin, 4/5/8 long → monero, …); the printed prefix is not used to choose a chain except to resolve the Dogecoin/Verge share of the D… base58 form",
  sourced_fields: [
    "address",
    "prefix",
    "chain",
    "entry.ent_num",
    "entry.name",
    "entry.type",
    "entry.programs",
    "entry.aliases",
    "snapshot_date",
    "source_url",
    "source_sha256",
    "source_date",
    "list_version",
  ],
  ranking: "no score, confidence, probability or similarity value is returned",
  disclaimer:
    "an address hit is an exact match against the free-text OFAC SDN digital-currency clauses, not identity proof; a no-match is scoped to OFAC SDN as of the snapshot date and is not a clearance",
} as const;

export const OFAC_ADDRESS_MATCH_DISCLAIMER =
  "an address match is an exact match against the OFAC SDN digital-currency remarks, not identity proof; confirm the entry and source before acting";
export const OFAC_ADDRESS_NO_MATCH_DISCLAIMER =
  "no address match in the OFAC SDN digital-currency clauses as of the snapshot date; this is not a clearance — the clause lives in free text on 114 SDN entries, other lists are not covered, and the snapshot is dated";

export interface OfacAddressMatch {
  address: string;
  prefix: string;
  chain: OfacAddressChain;
  entry: OfacAddressEntry;
  snapshot_date: string;
  match: { field: "digital_currency_address"; method: "exact" };
}

export interface OfacAddressScreenResponse {
  schema_version: typeof OFAC_ADDRESSES_SCHEMA_VERSION;
  handler: typeof OFAC_ADDRESSES_HANDLER;
  verdict: "match" | "no_match";
  wording: string;
  address: string;
  query: { address: string; normalized: string };
  snapshot_date: string;
  scope: typeof OFAC_ADDRESS_SCOPE;
  matches: OfacAddressMatch[];
  match_count: number;
  prefixes: string[];
  chains: OfacAddressChain[];
  /** The first listing's fields for a single-answer convenience; `matches` carries every duplicate listing. */
  entry: OfacAddressEntry | null;
  prefix: string | null;
  chain: OfacAddressChain | null;
  source: OfacAddressesSource;
  match_contract: typeof OFAC_ADDRESS_MATCH_CONTRACT;
  disclaimer: string;
}

export class OfacAddressInputError extends Error {
  readonly code: "address_required" | "address_invalid";

  constructor(code: "address_required" | "address_invalid", message: string) {
    super(message);
    this.name = "OfacAddressInputError";
    this.code = code;
  }
}

export class OfacAddressUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "OfacAddressUnavailableError";
  }
}

/** The exact wording for both branches; the date is the snapshot date, never the request time. */
export function ofacAddressWording(verdict: "match" | "no_match", snapshotDate: string): string {
  return verdict === "match"
    ? `address match in the OFAC SDN digital-currency clauses as of ${snapshotDate}`
    : `no address match in the OFAC SDN digital-currency clauses as of ${snapshotDate}`;
}

function collapse(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

/** Minimal RFC 4180 reader (same rules as scripts/build-sanctions-index.mjs): quoted delimiters, doubled quotes, quoted newlines. */
export function parseCsv(text: string, delimiter = ","): string[][] {
  const source = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const rows: string[][] = [];
  let field = "";
  let row: string[] = [];
  let quoted = false;
  for (let i = 0; i < source.length; i += 1) {
    const ch = source[i];
    if (quoted) {
      if (ch === '"') {
        if (source[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          quoted = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      quoted = true;
    } else if (ch === delimiter) {
      row.push(field);
      field = "";
    } else if (ch === "\n") {
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else if (ch !== "\r") {
      field += ch;
    }
  }
  if (field !== "" || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

const DIGITAL_CURRENCY_CLAUSE = /Digital Currency Address\s*-\s*([A-Za-z0-9]+)\s+([A-Za-z0-9]{20,})/g;

/** The complete Digital Currency Address clauses in one Remarks field, in the order printed. */
export function parseDigitalCurrencyClausesFromRemarks(remarks: string): Array<{ prefix: string; address: string }> {
  const clauses: Array<{ prefix: string; address: string }> = [];
  for (const match of String(remarks ?? "").matchAll(DIGITAL_CURRENCY_CLAUSE)) {
    clauses.push({ prefix: match[1], address: match[2] });
  }
  return clauses;
}

const OFAC_KINDS: Record<string, OfacAddressKind> = {
  individual: "individual",
  vessel: "vessel",
  aircraft: "aircraft",
  entity: "entity",
};

export function parseOfacEntryPrograms(raw: string): string[] {
  const text = collapse(String(raw ?? ""));
  if (!text || text === "-0-") return [];
  const seen = new Set<string>();
  const programs: string[] = [];
  for (const part of text.split(/[\[\]]+/)) {
    const code = collapse(part);
    if (!code || code === "-0-") continue;
    const key = code.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    programs.push(code);
  }
  return programs;
}

export function parseOfacEntryAliases(remarks: string, primaryName: string): string[] {
  const seen = new Set([primaryName.toLowerCase()]);
  const aliases: string[] = [];
  for (const match of String(remarks ?? "").matchAll(/(?:a\.k\.a\.|f\.k\.a\.|n\.k\.a\.)\s*['"]([^'"]+)['"]/gi)) {
    const alias = collapse(match[1]);
    if (!alias) continue;
    const key = alias.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    aliases.push(alias);
  }
  return aliases;
}

/**
 * Parse the SDN.CSV text into the stored entries and address listings. Rows without a clause are ignored; a file
 * with zero complete clauses throws, because a zero parse is a parser/format failure, not "no addresses".
 */
export function parseDigitalCurrencyAddressesFromSdnCsv(csvText: string): {
  entries: OfacAddressEntry[];
  clauses: OfacAddressClause[];
} {
  const rows = parseCsv(csvText);
  const entries = new Map<string, OfacAddressEntry>();
  const clauses: OfacAddressClause[] = [];
  for (const row of rows) {
    if (row.length < 12) continue;
    const entNum = collapse(row[0]);
    if (!/^\d+$/.test(entNum)) continue;
    const remarks = row[11] ?? "";
    const found = parseDigitalCurrencyClausesFromRemarks(remarks);
    if (found.length === 0) continue;
    const name = collapse(row[1]);
    if (!name) continue;
    if (!entries.has(entNum)) {
      entries.set(entNum, {
        ent_num: entNum,
        name,
        type: OFAC_KINDS[collapse(row[2]).toLowerCase()] ?? "unknown",
        programs: parseOfacEntryPrograms(row[3]),
        aliases: parseOfacEntryAliases(remarks, name),
      });
    }
    for (const clause of found) {
      clauses.push({ ent_num: entNum, prefix: clause.prefix, address: clause.address });
    }
  }
  if (entries.size === 0 || clauses.length === 0) {
    throw new Error("parsed zero Digital Currency Address clauses from the SDN remarks");
  }
  const sortedEntries = [...entries.values()].sort((a, b) => {
    const diff = Number(a.ent_num) - Number(b.ent_num);
    return diff !== 0 ? diff : a.ent_num < b.ent_num ? -1 : a.ent_num > b.ent_num ? 1 : 0;
  });
  return { entries: sortedEntries, clauses };
}

/**
 * Infer the chain from the address form, not from the publisher's prefix.
 *
 * The one form collision is `D…` 34-char Base58Check: Dogecoin and Verge share the 0x1e version byte, so the printed
 * prefix is accepted only for that collision (and only to say `verge` for `XVG`). Every other chain is decided by
 * the address form alone, which is why USDT's Tron `T…` addresses are `tron`, USDT's `0x…` addresses are `evm`,
 * and XBT's one `T…` address is `tron`.
 */
export function inferChainFromAddressForm(address: string, printedPrefix?: string): OfacAddressChain {
  const value = String(address ?? "").trim();
  if (/^0[xX][0-9a-fA-F]{40}$/.test(value)) return "evm";
  if (/^bc1[a-z0-9]{20,}$/i.test(value)) return "bitcoin";
  if (/^[13][1-9A-HJ-NP-Za-km-z]{25,34}$/.test(value)) return "bitcoin";
  if (/^ltc1[a-z0-9]{20,}$/i.test(value)) return "litecoin";
  if (/^[LM][1-9A-HJ-NP-Za-km-z]{25,34}$/.test(value)) return "litecoin";
  if (/^T[1-9A-HJ-NP-Za-km-z]{19,40}$/.test(value)) return "tron";
  if (/^bnb1[a-z0-9]{20,}$/i.test(value)) return "bnb-beacon-chain";
  if (/^q[a-z0-9]{40,45}$/.test(value)) return "bitcoin-cash";
  if (/^G[1-9A-HJ-NP-Za-km-z]{33}$/.test(value)) return "bitcoin-gold";
  if (/^X[1-9A-HJ-NP-Za-km-z]{33}$/.test(value)) return "dash";
  if (/^t[13][1-9A-HJ-NP-Za-km-z]{32,34}$/.test(value)) return "zcash";
  if (/^D[1-9A-HJ-NP-Za-km-z]{33}$/.test(value)) {
    return printedPrefix?.toUpperCase() === "XVG" ? "verge" : "dogecoin";
  }
  if (/^[458][0-9A-Za-z]{59,109}$/.test(value)) return "monero";
  if (/^[1-9A-HJ-NP-Za-km-z]{43,44}$/.test(value)) return "solana";
  return "unknown";
}

/** EVM 0x addresses compare case-insensitively; base58/bech32 compare exactly. */
export function addressComparisonKey(address: string): string {
  const value = String(address ?? "").trim();
  if (/^0[xX][0-9a-fA-F]{40}$/.test(value)) return `0x${value.slice(2).toLowerCase()}`;
  return value;
}

/** Validate the stored snapshot before it can answer: a partial file fails closed, never as a no-match. */
export function assertOfacAddressesDatasetIntegrity(dataset: OfacAddressesDataset): string | null {
  if (!dataset || typeof dataset !== "object") return "the stored OFAC address dataset is not readable";
  if (dataset.dataset !== OFAC_ADDRESSES_DATASET_ID) {
    return `the stored dataset is ${JSON.stringify(dataset.dataset)}, not ${OFAC_ADDRESSES_DATASET_ID}`;
  }
  if (typeof dataset.snapshot_date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(dataset.snapshot_date)) {
    return "the stored OFAC address dataset has no valid snapshot_date (YYYY-MM-DD)";
  }
  if (!Array.isArray(dataset.entries) || !Array.isArray(dataset.clauses)) {
    return "the stored OFAC address dataset has no entries or clauses array";
  }
  if (dataset.entries.length === 0 || dataset.clauses.length === 0) {
    return "the stored OFAC address dataset parsed zero entries or clauses; refusing to answer no-match from an empty parse";
  }
  const source = dataset.source;
  if (
    !source ||
    typeof source.url !== "string" ||
    source.url.length === 0 ||
    typeof source.sha256 !== "string" ||
    !/^[0-9a-f]{64}$/.test(source.sha256) ||
    typeof source.listVersion !== "string" ||
    source.listVersion.length === 0 ||
    typeof source.sourceDate !== "string" ||
    !/^\d{4}-\d{2}-\d{2}$/.test(source.sourceDate)
  ) {
    return "the stored OFAC address dataset source metadata is incomplete";
  }
  if (typeof dataset.builtAt !== "string" || dataset.builtAt.length === 0) {
    return "the stored OFAC address dataset has no builtAt timestamp";
  }
  const counts = dataset.counts;
  if (!counts || counts.entries !== dataset.entries.length || counts.clauses !== dataset.clauses.length) {
    return `the stored OFAC address dataset declares ${JSON.stringify(counts)} but holds ${dataset.entries.length} entries and ${dataset.clauses.length} clauses`;
  }
  const knownEntries = new Set<string>();
  for (const entry of dataset.entries) {
    if (typeof entry.ent_num !== "string" || entry.ent_num.length === 0 || typeof entry.name !== "string" || entry.name.length === 0) {
      return "a stored OFAC address entry is missing ent_num or name";
    }
    if (knownEntries.has(entry.ent_num)) return `stored OFAC address entry ${entry.ent_num} appears twice`;
    knownEntries.add(entry.ent_num);
  }
  const prefixes = new Set<string>();
  for (const clause of dataset.clauses) {
    if (
      typeof clause.ent_num !== "string" ||
      typeof clause.prefix !== "string" ||
      typeof clause.address !== "string" ||
      clause.prefix.length === 0 ||
      clause.address.length === 0
    ) {
      return "a stored OFAC address clause is incomplete";
    }
    if (!knownEntries.has(clause.ent_num)) {
      return `stored OFAC address clause names entry ${clause.ent_num}, which is not in entries`;
    }
    prefixes.add(clause.prefix);
  }
  if (counts.prefixes !== prefixes.size) {
    return `the stored OFAC address dataset declares ${counts.prefixes} prefixes but holds ${prefixes.size}`;
  }
  return null;
}

interface PreparedAddressIndex {
  entries: Map<string, OfacAddressEntry>;
  clausesByKey: Map<string, OfacAddressClause[]>;
}

const preparedCache = new WeakMap<OfacAddressesDataset, PreparedAddressIndex>();

function prepareAddressIndex(dataset: OfacAddressesDataset): PreparedAddressIndex {
  const cached = preparedCache.get(dataset);
  if (cached) return cached;
  const entries = new Map(dataset.entries.map((entry) => [entry.ent_num, entry]));
  const clausesByKey = new Map<string, OfacAddressClause[]>();
  for (const clause of dataset.clauses) {
    const key = addressComparisonKey(clause.address);
    const list = clausesByKey.get(key);
    if (list) list.push(clause);
    else clausesByKey.set(key, [clause]);
  }
  const prepared = { entries, clausesByKey };
  preparedCache.set(dataset, prepared);
  return prepared;
}

function cloneEntry(entry: OfacAddressEntry): OfacAddressEntry {
  return {
    ent_num: entry.ent_num,
    name: entry.name,
    type: entry.type,
    programs: [...entry.programs],
    aliases: [...entry.aliases],
  };
}

/**
 * Screen one address against the stored snapshot and return the contract response. Throws
 * `OfacAddressInputError` for a missing/empty/over-long address and `OfacAddressUnavailableError` for an invalid
 * snapshot — neither is ever turned into a no-match.
 */
export function screenOfacAddress(dataset: OfacAddressesDataset, rawAddress: string): OfacAddressScreenResponse {
  if (typeof rawAddress !== "string") {
    throw new OfacAddressInputError("address_invalid", "`address` must be a string");
  }
  const address = rawAddress.trim();
  if (address.length === 0) {
    throw new OfacAddressInputError("address_required", "`address` must not be empty");
  }
  if (address.length > OFAC_ADDRESS_MAX_LENGTH) {
    throw new OfacAddressInputError(
      "address_invalid",
      `\`address\` is ${address.length} characters; this screen accepts up to ${OFAC_ADDRESS_MAX_LENGTH}`,
    );
  }
  const problem = assertOfacAddressesDatasetIntegrity(dataset);
  if (problem !== null) throw new OfacAddressUnavailableError(problem);

  const normalized = addressComparisonKey(address);
  const prepared = prepareAddressIndex(dataset);
  const listings = prepared.clausesByKey.get(normalized) ?? [];
  const matches: OfacAddressMatch[] = listings.map((clause) => {
    const entry = prepared.entries.get(clause.ent_num);
    if (!entry) throw new OfacAddressUnavailableError(`the listing names entry ${clause.ent_num}, which is not stored`);
    return {
      address: clause.address,
      prefix: clause.prefix,
      chain: inferChainFromAddressForm(clause.address, clause.prefix),
      entry: cloneEntry(entry),
      snapshot_date: dataset.snapshot_date,
      match: { field: "digital_currency_address", method: "exact" },
    };
  });
  const verdict = matches.length > 0 ? "match" : "no_match";
  const first = matches[0];
  const prefixes: string[] = [];
  const chains: OfacAddressChain[] = [];
  for (const item of matches) {
    if (!prefixes.includes(item.prefix)) prefixes.push(item.prefix);
    if (!chains.includes(item.chain)) chains.push(item.chain);
  }
  return {
    schema_version: OFAC_ADDRESSES_SCHEMA_VERSION,
    handler: OFAC_ADDRESSES_HANDLER,
    verdict,
    wording: ofacAddressWording(verdict, dataset.snapshot_date),
    address,
    query: { address, normalized },
    snapshot_date: dataset.snapshot_date,
    scope: OFAC_ADDRESS_SCOPE,
    matches,
    match_count: matches.length,
    prefixes,
    chains,
    entry: first ? first.entry : null,
    prefix: first ? first.prefix : null,
    chain: first ? first.chain : null,
    source: { ...dataset.source },
    match_contract: OFAC_ADDRESS_MATCH_CONTRACT,
    disclaimer: verdict === "match" ? OFAC_ADDRESS_MATCH_DISCLAIMER : OFAC_ADDRESS_NO_MATCH_DISCLAIMER,
  };
}

let datasetPromise: Promise<OfacAddressesDataset> | null = null;

/** Load the committed snapshot once per process. Nothing here calls the network. */
export function loadOfacAddresses(): Promise<OfacAddressesDataset> {
  datasetPromise ??= import("../../data/ofac-addresses.json")
    .then((module) => {
      const dataset = (module.default ?? module) as unknown as OfacAddressesDataset;
      const problem = assertOfacAddressesDatasetIntegrity(dataset);
      if (problem !== null) throw new Error(problem);
      return dataset;
    })
    .catch((error: unknown) => {
      datasetPromise = null;
      throw error;
    });
  return datasetPromise;
}

function addressFromRequest(request: Request, body: string): { ok: true; address: string } | { ok: false; detail: string } {
  const url = new URL(request.url);
  const queryAddress = url.searchParams.get("address");
  if (queryAddress !== null) return { ok: true, address: queryAddress };
  if (body.trim()) {
    try {
      const parsed = JSON.parse(body) as unknown;
      if (parsed !== null && typeof parsed === "object" && !Array.isArray(parsed)) {
        const candidate = (parsed as Record<string, unknown>).address;
        if (typeof candidate === "string") return { ok: true, address: candidate };
      }
    } catch {
      return { ok: false, detail: "the request body is not JSON" };
    }
  }
  return { ok: false, detail: "pass ?address=<wallet address>" };
}

/** Run the `ofac-addresses` hosted handler. No network call is made on this path. */
export async function runOfacAddressHandler(
  request: Request,
  body = "",
): Promise<{ status: number; body: unknown }> {
  const asked = addressFromRequest(request, body);
  if (!asked.ok) {
    return {
      status: 400,
      body: { handler: OFAC_ADDRESSES_HANDLER, error: "address_required", detail: asked.detail },
    };
  }
  const address = asked.address.trim();
  if (address.length === 0) {
    return {
      status: 400,
      body: { handler: OFAC_ADDRESSES_HANDLER, error: "address_required", detail: "`address` must not be empty" },
    };
  }
  if (address.length > OFAC_ADDRESS_MAX_LENGTH) {
    return {
      status: 400,
      body: {
        handler: OFAC_ADDRESSES_HANDLER,
        error: "address_invalid",
        detail: `\`address\` is ${address.length} characters; this screen accepts up to ${OFAC_ADDRESS_MAX_LENGTH}`,
      },
    };
  }

  let dataset: OfacAddressesDataset;
  try {
    dataset = await loadOfacAddresses();
  } catch (error) {
    return {
      status: 503,
      body: {
        handler: OFAC_ADDRESSES_HANDLER,
        error: "address_snapshot_unavailable",
        detail: error instanceof Error ? error.message : "the stored OFAC address snapshot could not be read",
      },
    };
  }
  return { status: 200, body: screenOfacAddress(dataset, address) };
}
