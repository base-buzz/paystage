/**
 * Parser for Harris County, TX parcel/deed sources into the RecordSeal raw
 * record shape:
 *
 *   {
 *     schema, id, source_id, source_class, source_version, jurisdiction,
 *     entity_type, native_id, source_url, source_dataset_id, retrieved_at,
 *     raw_sha256, licence_record_id, content_type, storage_location,
 *     payload, promoted_at
 *   }
 *
 * Two source shapes are parsed:
 *   1. HCAD public data account bundles (`parseHcadAccount` /
 *      `parseHcadBundle` / `parseHcadTsv`): one raw record per HCAD account
 *      (`real_acct.txt` row + matching `owners.txt` and `deeds.txt` rows).
 *   2. Harris County Clerk real property search result rows
 *      (`parseClerkSearchHtml` / `parseClerkRow`): one raw record per Clerk
 *      instrument (file number, file date, type, vol/page, parties, legal
 *      description, pages, film code).
 *
 * `raw_sha256` is the SHA-256 of the key-sorted canonical JSON of `payload`,
 * so the same source rows always hash to the same value.
 */

import { createHash } from "node:crypto";
import {
  CLERK,
  CLERK_SOURCE_ID,
  CLERK_SOURCE_VERSION,
  DATASET,
  JURISDICTION,
  LICENCE_RECORD_ID,
  SOURCE_CLASS,
  SOURCE_ID,
  SOURCE_VERSION,
} from "./source.js";

const ISO_DATETIME_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/;
const HCAD_ACCOUNT_RE = /^\d{13}$/;
const CLERK_FILE_RE = /^[A-Z0-9][A-Z0-9-]*$/;

export function stableStringify(value) {
  if (value === undefined) return "null";
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) {
    return `[${value.map((item) => stableStringify(item)).join(",")}]`;
  }
  const keys = Object.keys(value).sort();
  return `{${keys
    .map((key) => `${JSON.stringify(key)}:${stableStringify(value[key])}`)
    .join(",")}}`;
}

export function sha256Hex(value) {
  return createHash("sha256").update(value).digest("hex");
}

function requireRetrievedAt(value) {
  if (
    typeof value !== "string" ||
    !ISO_DATETIME_RE.test(value) ||
    Number.isNaN(Date.parse(value))
  ) {
    throw new Error(
      "context.retrieved_at must be an ISO-8601 UTC date-time (e.g. 2026-12-30T14:16:30Z)",
    );
  }
  return value;
}

function requirePlainObject(value, label) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(`${label} must be an object`);
  }
  return value;
}

function requireArray(value, label) {
  if (!Array.isArray(value)) throw new Error(`${label} must be an array`);
  return value;
}

function trimValue(value) {
  if (value === null || value === undefined) return "";
  return String(value).replace(/\s+/g, " ").trim();
}

function cleanRow(row, label) {
  requirePlainObject(row, label);
  const out = {};
  for (const [key, value] of Object.entries(row)) out[key] = trimValue(value);
  return out;
}

function cleanAccount(value) {
  const acct = trimValue(value).replace(/\s+/g, "");
  return acct;
}

/**
 * Parse one HCAD tab-delimited text file (header row + data rows, e.g.
 * `real_acct.txt`) into an array of plain row objects with trimmed values.
 * Empty lines are skipped.
 */
export function parseHcadTsv(text) {
  if (typeof text !== "string") throw new Error("HCAD TSV input must be a string");
  const lines = text.split(/\r?\n/).filter((line) => line.trim() !== "");
  if (lines.length === 0) throw new Error("HCAD TSV input is empty");
  const header = lines[0].split("\t").map((cell) => trimValue(cell));
  if (header.length === 0 || header.some((cell) => cell === "")) {
    throw new Error("HCAD TSV header has empty column names");
  }
  return lines.slice(1).map((line) => {
    const cells = line.split("\t");
    const row = {};
    for (let i = 0; i < header.length; i += 1) {
      row[header[i]] = trimValue(cells[i]);
    }
    return row;
  });
}

/**
 * Parse one HCAD account bundle into a RecordSeal raw record.
 *
 * `bundle` is `{ real_acct, owners?, deeds? }` (or `{ realAcct, ... }` alias
 * not accepted — source keys are the TSV headers). `context.retrieved_at` is
 * required; `context.source_url` / `source_version` may override defaults.
 */
export function parseHcadAccount(bundle, context = {}) {
  const input = requirePlainObject(bundle, "HCAD account bundle");
  const acctRow = cleanRow(input.real_acct, "HCAD real_acct row");
  const account = cleanAccount(acctRow.acct);
  if (!HCAD_ACCOUNT_RE.test(account)) {
    throw new Error(
      `HCAD real_acct row has missing or invalid acct ${JSON.stringify(acctRow.acct)}`,
    );
  }
  acctRow.acct = account;

  const owners = requireArray(input.owners ?? [], "HCAD owners").map((row, index) => {
    const cleaned = cleanRow(row, `HCAD owners row ${index}`);
    if (cleaned.acct && cleanAccount(cleaned.acct) !== account) {
      throw new Error(
        `HCAD owners row ${index} belongs to account ${cleaned.acct}, expected ${account}`,
      );
    }
    cleaned.acct = account;
    return cleaned;
  });
  const deeds = requireArray(input.deeds ?? [], "HCAD deeds").map((row, index) => {
    const cleaned = cleanRow(row, `HCAD deeds row ${index}`);
    if (cleaned.acct && cleanAccount(cleaned.acct) !== account) {
      throw new Error(
        `HCAD deeds row ${index} belongs to account ${cleaned.acct}, expected ${account}`,
      );
    }
    cleaned.acct = account;
    return cleaned;
  });

  const retrievedAt = requireRetrievedAt(context.retrieved_at);
  const payload = { real_acct: acctRow, owners, deeds };
  const sourceVersion = context.source_version ?? SOURCE_VERSION;

  return {
    schema: "recordseal.record.v1",
    id: `${SOURCE_ID}:${account}`,
    source_id: SOURCE_ID,
    source_class: SOURCE_CLASS,
    source_version: sourceVersion,
    jurisdiction: context.jurisdiction ?? JURISDICTION,
    entity_type: "parcel",
    native_id: account,
    source_url: context.source_url ?? DATASET.zip_url,
    source_dataset_id: context.source_dataset_id ?? "hcad-cama-real_acct_owner",
    retrieved_at: retrievedAt,
    raw_sha256: sha256Hex(stableStringify(payload)),
    licence_record_id: context.licence_record_id ?? LICENCE_RECORD_ID,
    content_type: "application/json",
    storage_location: context.storage_location ?? null,
    payload,
    promoted_at: context.promoted_at ?? null,
  };
}

/**
 * Parse a fixture (or `{ accounts: [...] }` bundle) of HCAD account rows.
 * Inputs accepted:
 *   - fixture object `{ hcad: { accounts: [...] }, fetched_at }`
 *   - `{ accounts: [...] }`
 *   - an array of account bundles
 */
export function parseHcadBundle(input, context = {}) {
  let accounts;
  let fixtureFetchedAt = null;
  if (Array.isArray(input)) {
    accounts = input;
  } else {
    const object = requirePlainObject(input, "HCAD bundle");
    if (object.hcad && Array.isArray(object.hcad.accounts)) {
      accounts = object.hcad.accounts;
      fixtureFetchedAt = object.hcad.fetched_at ?? object.fetched_at ?? null;
    } else if (Array.isArray(object.accounts)) {
      accounts = object.accounts;
      fixtureFetchedAt = object.fetched_at ?? null;
    } else {
      throw new Error(
        "HCAD bundle must be an array of accounts or an object with accounts/hcad.accounts",
      );
    }
  }
  const retrievedAt = requireRetrievedAt(context.retrieved_at ?? fixtureFetchedAt);
  const seen = new Set();
  return accounts.map((bundle) => {
    const record = parseHcadAccount(bundle, { ...context, retrieved_at: retrievedAt });
    if (seen.has(record.native_id)) {
      throw new Error(`duplicate HCAD account ${record.native_id}`);
    }
    seen.add(record.native_id);
    return record;
  });
}

// ---------------------------------------------------------------------------
// Harris County Clerk real property search HTML
// ---------------------------------------------------------------------------

function decodeHtml(value) {
  return String(value ?? "")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, " ")
    .replace(/&#(\d+);/g, (_, code) => String.fromCharCode(Number(code)))
    .replace(/\s+/g, " ")
    .trim();
}

function stripTags(value) {
  return decodeHtml(String(value ?? "").replace(/<[^>]*>/g, " "));
}

function spanText(block, idSuffix) {
  const re = new RegExp(
    `<span[^>]*id="[^"]*${idSuffix}"[^>]*>([\\s\\S]*?)</span>`,
    "i",
  );
  const match = block.match(re);
  return match ? stripTags(match[1]) : "";
}

function parseClerkRowBlock(block) {
  const fileNoMatch = block.match(
    /id="[^"]*ListView1_ctrl\d+_lblFileNo"[^>]*>([\s\S]*?)<\/span>/i,
  );
  if (!fileNoMatch) return null;
  const fileNumber = stripTags(fileNoMatch[1]).toUpperCase();
  if (!CLERK_FILE_RE.test(fileNumber)) {
    throw new Error(`Clerk result row has invalid file number ${JSON.stringify(fileNumber)}`);
  }
  const fileDate = spanText(block, "_lblFileDate");
  const typeMatch = block.match(
    /id="[^"]*ListView1_ctrl\d+_lnkdetailtest"[^>]*>([\s\S]*?)<\/a>/i,
  );
  const instrumentType = typeMatch ? stripTags(typeMatch[1]) : "";
  const volume = spanText(block, "_lblVolNo");
  const page = spanText(block, "_lblPageNo");
  const pagesText = spanText(block, "_lblPgs");
  const pages = /^\d+$/.test(pagesText) ? Number(pagesText) : null;
  const filmMatch = block.match(
    /id="[^"]*ListView1_ctrl\d+_hfFilmCode"[^>]*value="([^"]*)"/i,
  );
  const filmCode = filmMatch ? decodeHtml(filmMatch[1]) : "";

  const parties = [];
  const partyRe =
    /<tr[^>]*id="[^"]*_lvOR_ctrl\d+_row"[^>]*>([\s\S]*?)<\/tr>/gi;
  let partyMatch;
  while ((partyMatch = partyRe.exec(block)) !== null) {
    const rowHtml = partyMatch[1];
    const roleMatch = rowHtml.match(/<b>([\s\S]*?)<\/b>/i);
    const nameMatch = rowHtml.match(
      /id="[^"]*_lblNames"[^>]*>([\s\S]*?)<\/span>/i,
    );
    if (!roleMatch || !nameMatch) continue;
    const role = stripTags(roleMatch[1]).replace(/:$/, "").trim();
    const name = stripTags(nameMatch[1]);
    if (name !== "") parties.push({ role, name });
  }

  const legalMap = {
    lblSubDivAdd: "subdivision",
    lblSection: "section",
    lblLot: "lot",
    lblBlock: "block",
    lblUnit: "unit",
    lblAbstract: "abstract",
    lblOutLot: "outlot",
    lblTract: "tract",
    lblReserve: "reserve",
    lblComment: "comment",
  };
  const legal = {};
  for (const [lbl, key] of Object.entries(legalMap)) {
    const value = spanText(block, `_${lbl}`);
    if (value !== "") legal[key] = value;
  }

  return {
    file_number: fileNumber,
    file_date: fileDate,
    instrument_type: instrumentType,
    volume: volume || null,
    page: page || null,
    pages,
    film_code: filmCode || null,
    parties,
    legal,
  };
}

/**
 * Parse one structured Clerk result row into a RecordSeal raw record.
 * `context.retrieved_at` is required.
 */
export function parseClerkRow(row, context = {}) {
  const input = requirePlainObject(row, "Clerk result row");
  const fileNumber = trimValue(input.file_number ?? input.fileNumber).toUpperCase();
  if (!CLERK_FILE_RE.test(fileNumber)) {
    throw new Error(
      `Clerk result row has missing or invalid file_number ${JSON.stringify(input.file_number)}`,
    );
  }
  const parties = requireArray(input.parties ?? [], "Clerk parties").map((party) => ({
    role: trimValue(party?.role),
    name: trimValue(party?.name),
  }));
  const legalIn = requirePlainObject(input.legal ?? {}, "Clerk legal");
  const legal = {};
  for (const key of [
    "subdivision",
    "section",
    "lot",
    "block",
    "unit",
    "abstract",
    "outlot",
    "tract",
    "reserve",
    "comment",
  ]) {
    const value = trimValue(legalIn[key]);
    if (value !== "") legal[key] = value;
  }
  const pages = input.pages === null || input.pages === undefined || input.pages === ""
    ? null
    : Number(input.pages);
  const payload = {
    file_number: fileNumber,
    file_date: trimValue(input.file_date),
    instrument_type: trimValue(input.instrument_type),
    volume: trimValue(input.volume) || null,
    page: trimValue(input.page) || null,
    pages: Number.isInteger(pages) ? pages : null,
    film_code: trimValue(input.film_code) || null,
    parties,
    legal,
  };

  const retrievedAt = requireRetrievedAt(context.retrieved_at);
  const sourceVersion = context.source_version ?? CLERK_SOURCE_VERSION;
  const sourceUrl =
    context.source_url ??
    `${CLERK.search_url}?file_number=${encodeURIComponent(fileNumber)}`;

  return {
    schema: "recordseal.record.v1",
    id: `${CLERK_SOURCE_ID}:${fileNumber}`,
    source_id: CLERK_SOURCE_ID,
    source_class: SOURCE_CLASS,
    source_version: sourceVersion,
    jurisdiction: context.jurisdiction ?? JURISDICTION,
    entity_type: "deed",
    native_id: fileNumber,
    source_url: sourceUrl,
    source_dataset_id: context.source_dataset_id ?? "harris-clerk-rp-search",
    retrieved_at: retrievedAt,
    raw_sha256: sha256Hex(stableStringify(payload)),
    licence_record_id: context.licence_record_id ?? LICENCE_RECORD_ID,
    content_type: "application/json",
    storage_location: context.storage_location ?? null,
    payload,
    promoted_at: context.promoted_at ?? null,
  };
}

/**
 * Extract result rows from a Harris County Clerk real property search HTML
 * response (or a fixture of `<tr valign="top" class="odd|even">` row blocks)
 * and return structured rows.
 */
export function parseClerkSearchRowsHtml(html) {
  if (typeof html !== "string") {
    throw new Error("Clerk search HTML must be a string");
  }
  const starts = [];
  const startRe = /<tr[^>]*valign="top"[^>]*class="(?:odd|even)"[^>]*>/gi;
  let match;
  while ((match = startRe.exec(html)) !== null) starts.push(match.index);
  if (starts.length === 0) {
    throw new Error("Clerk search HTML has no result rows");
  }
  const rows = [];
  for (let i = 0; i < starts.length; i += 1) {
    const block = html.slice(starts[i], i + 1 < starts.length ? starts[i + 1] : html.length);
    const row = parseClerkRowBlock(block);
    if (row) rows.push(row);
  }
  if (rows.length === 0) throw new Error("Clerk search HTML has no parseable result rows");
  return rows;
}

/**
 * Parse a Clerk search HTML response (or fixture) into RecordSeal raw records.
 * `filter` may supply `{ instrument_type: "DEED" }` to keep only matching rows.
 */
export function parseClerkSearchHtml(html, context = {}) {
  let rows = parseClerkSearchRowsHtml(html);
  const wantedType = trimValue(context.instrument_type).toUpperCase();
  if (wantedType !== "") {
    rows = rows.filter((row) => row.instrument_type.toUpperCase() === wantedType);
  }
  const retrievedAt = requireRetrievedAt(context.retrieved_at);
  const seen = new Set();
  return rows.map((row) => {
    const record = parseClerkRow(row, { ...context, retrieved_at: retrievedAt });
    if (seen.has(record.native_id)) {
      throw new Error(`duplicate Clerk file number ${record.native_id}`);
    }
    seen.add(record.native_id);
    return record;
  });
}

/** Parse the full fixture file (HCAD accounts + Clerk HTML rows). */
export function parseHarrisFixture(fixture, context = {}) {
  const object = requirePlainObject(fixture, "Harris fixture");
  const retrievedAt = requireRetrievedAt(
    context.retrieved_at ?? object.fetched_at ?? null,
  );
  const hcadRecords =
    object.hcad && Array.isArray(object.hcad.accounts)
      ? parseHcadBundle(object.hcad, {
          ...context,
          retrieved_at: context.hcad_retrieved_at ?? object.hcad.fetched_at ?? retrievedAt,
        })
      : [];
  let clerkRecords = [];
  if (object.clerk) {
    const clerkContext = {
      ...context,
      retrieved_at: context.clerk_retrieved_at ?? object.clerk.fetched_at ?? retrievedAt,
    };
    if (Array.isArray(object.clerk.rows)) {
      clerkRecords = object.clerk.rows.map((row) => parseClerkRow(row, clerkContext));
    } else if (typeof object.clerk.deed_rows_html === "object") {
      const html = Array.isArray(object.clerk.deed_rows_html)
        ? object.clerk.deed_rows_html.join("\n")
        : String(object.clerk.deed_rows_html);
      clerkRecords = parseClerkSearchHtml(html, clerkContext);
    }
  }
  return { hcadRecords, clerkRecords, records: [...hcadRecords, ...clerkRecords] };
}
