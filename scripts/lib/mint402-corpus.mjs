/**
 * The wave-one mint402 corpus (#1263): licence read as a catalogue field, plus the parse facts.
 *
 * Two rules this module exists to enforce:
 *
 *   1. **The licence is read from the portal's own field.** CKAN carries `license_id` on the dataset
 *      record; Socrata carries `licenseId` on `/api/views/{id}.json` (the catalogue endpoint carries no
 *      licence at all). Nothing here reads a licence from an HTML page or from prose; a missing field
 *      is `null` and is refused as "licence not stated".
 *   2. **Admission is one allowlist lookup.** A dataset is admitted only when that field value is an
 *      admitted id in `data/mint402-corpus/licence-allowlist.json` (the #1270/#1281/#1302 snapshot).
 *      `SEE_TERMS_OF_USE`, `notspecified`, an absent field and an unknown id are all refused.
 *
 * The analysis half parses CSV, JSON, XLSX and ZIP with stdlib only (no dependency), records columns
 * and a deterministic PII verdict, and never stores cell values. The live fetcher is
 * `scripts/scan-mint402-corpus.mjs`; the offline guard is `scripts/check-mint402-corpus.mjs`.
 */
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import * as zlib from "node:zlib";

import { parseCsv } from "./mint.mjs";

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
export const SELECTION_PATH = "data/mint402-corpus/wave-one-selection.json";
export const ALLOWLIST_PATH = "data/mint402-corpus/licence-allowlist.json";
export const ARTEFACT_PATH = "docs/state/mint402-corpus-wave-one.json";
export const SCHEMA_VERSION = 1;
export const WAVE = "wave-one";
export const SOURCE_COUNT = 10;

/** The eight portals this wave draws from (#1263/R376). */
export const PORTALS = [
  { id: "data.gov.uk", engine: "CKAN", baseUrl: "https://data.gov.uk", licenceField: "license_id" },
  { id: "open.canada.ca", engine: "CKAN", baseUrl: "https://open.canada.ca/data", licenceField: "license_id" },
  { id: "data.gov.ie", engine: "CKAN", baseUrl: "https://data.gov.ie", licenceField: "license_id" },
  { id: "data.ca.gov", engine: "CKAN", baseUrl: "https://data.ca.gov", licenceField: "license_id" },
  { id: "data.ny.gov", engine: "Socrata", baseUrl: "https://data.ny.gov", licenceField: "licenseId" },
  { id: "data.cityofchicago.org", engine: "Socrata", baseUrl: "https://data.cityofchicago.org", licenceField: "licenseId" },
  { id: "data.texas.gov", engine: "Socrata", baseUrl: "https://data.texas.gov", licenceField: "licenseId" },
  { id: "data.sf.gov", engine: "Socrata", baseUrl: "https://data.sf.gov", licenceField: "licenseId" },
];

export const PORTAL_IDS = PORTALS.map((portal) => portal.id);

/** The shapes wave one must cover: the four first-class formats plus an existing API. */
export const SHAPES = ["csv", "json", "xlsx", "zip", "api"];

export const PII_VERDICTS = ["none_detected", "possible_pii", "pii_detected"];

/**
 * #1603/R442: the eight OGL ids are eight separate instruments, not one "OGL v3.0".
 * The conditions flags are shared; the version, governing law, courts, statement and language are per id.
 */
export const OGL_ADMITTED = [
  "uk-ogl",
  "ca-ogl-lgo",
  "yk-oglyk",
  "ns-oglns",
  "nwt-tno",
  "ab-ogla",
  "bc-oglbc",
  "nb-oglnb",
];

export const OGL_VERSIONS = {
  "uk-ogl": "3.0",
  "ca-ogl-lgo": "2.0",
  "yk-oglyk": "2.0",
  "ns-oglns": "1.1",
  "nwt-tno": "1.0",
  "ab-ogla": "2.2",
  "bc-oglbc": "2.0",
  "nb-oglnb": "2",
};

export const NWT_ENGLISH_STATEMENT =
  "Contains information licensed under the Open Government Licence Northwest Territories.";
export const NWT_FRENCH_STATEMENT =
  "Contient des renseignements visés par la licence du gouvernement ouvert des Territoires du Nord-Ouest.";
export const NWT_ENGLISH_HOST = "gnwt.ca";
export const NWT_FRENCH_HOST = "gov.nt.ca";

/**
 * Offline guard for the eight OGL entries. It fails when any OGL id lacks `licence_version`,
 * `governing_law` or `courts` (the key must exist; only the UK licence has no courts clause, recorded
 * as null), when a non-UK id prints the UK "v3.0" statement, when all eight share one label/statement,
 * or when `nwt-tno` prints an English statement without the English gnwt.ca page (or French without
 * the French gov.nt.ca page).
 */
export function oglInstrumentProblems(allowlist) {
  const problems = [];
  const admitted = Array.isArray(allowlist?.admitted) ? allowlist.admitted : [];
  const byId = new Map(admitted.filter((entry) => entry && typeof entry === "object").map((entry) => [entry.id, entry]));
  const statements = new Map();
  const labels = [];

  for (const id of OGL_ADMITTED) {
    const entry = byId.get(id);
    if (!entry) {
      problems.push(`allowlist is missing OGL id ${id}`);
      continue;
    }
    for (const field of ["licence_version", "governing_law", "courts"]) {
      if (!(field in entry)) problems.push(`OGL id ${id} lacks ${field}`);
    }
    if (typeof entry.licence_version !== "string" || !entry.licence_version.trim()) {
      problems.push(`OGL id ${id} lacks a licence_version string`);
    } else if (entry.licence_version !== OGL_VERSIONS[id]) {
      problems.push(
        `OGL id ${id} licence_version ${JSON.stringify(entry.licence_version)} does not match the recorded ` +
          `version ${JSON.stringify(OGL_VERSIONS[id])}`,
      );
    }
    if (typeof entry.licence_version_sentence !== "string" || !entry.licence_version_sentence.trim()) {
      problems.push(`OGL id ${id} lacks licence_version_sentence (the sentence read from the licence URL)`);
    }
    if (typeof entry.governing_law !== "string" || !entry.governing_law.trim()) {
      problems.push(`OGL id ${id} lacks governing_law`);
    }
    if (id === "uk-ogl") {
      if (entry.courts !== null) {
        problems.push(`OGL id uk-ogl courts must be null (the UK licence states no courts clause)`);
      }
    } else if (typeof entry.courts !== "string" || !entry.courts.trim()) {
      problems.push(`OGL id ${id} lacks courts`);
    }
    if (typeof entry.licence_language !== "string" || !entry.licence_language.trim()) {
      problems.push(`OGL id ${id} lacks licence_language`);
    }

    if (typeof entry.label === "string" && entry.label.trim()) labels.push(entry.label.trim());
    const statement = typeof entry.standard_attribution === "string" ? entry.standard_attribution.trim() : "";
    if (!statement) {
      problems.push(`OGL id ${id} lacks standard_attribution`);
      continue;
    }
    statements.set(id, statement);
    if (id === "uk-ogl") {
      if (!statement.includes("v3.0")) {
        problems.push(`OGL id uk-ogl standard_attribution does not print "v3.0"`);
      }
    } else {
      if (/v3\.0/i.test(statement)) {
        problems.push(`non-UK OGL id ${id} standard_attribution labels it "v3.0": ${JSON.stringify(statement)}`);
      }
      if (/^contains public sector information licensed under the open government licence/i.test(statement)) {
        problems.push(`non-UK OGL id ${id} carries the UK standard_attribution`);
      }
    }
  }

  if (statements.size === OGL_ADMITTED.length && new Set(statements.values()).size === 1) {
    problems.push(`all eight OGL ids share one standard_attribution: ${JSON.stringify([...statements.values()][0])}`);
  }
  if (labels.length === OGL_ADMITTED.length && new Set(labels).size === 1) {
    problems.push(`all eight OGL ids share one label: ${JSON.stringify(labels[0])}`);
  }

  const nwt = byId.get("nwt-tno");
  if (nwt) {
    const statement = typeof nwt.standard_attribution === "string" ? nwt.standard_attribution.trim() : "";
    const url = typeof nwt.licence_url === "string" ? nwt.licence_url : "";
    const language = typeof nwt.licence_language === "string" ? nwt.licence_language.toLowerCase() : "";
    const english = statement === NWT_ENGLISH_STATEMENT;
    const french = statement === NWT_FRENCH_STATEMENT;
    if (!english && !french) {
      problems.push(
        `OGL id nwt-tno standard_attribution is neither the English GNWT sentence nor the French served ` +
          `sentence: ${JSON.stringify(statement)}`,
      );
    }
    if (english) {
      if (language !== "en") {
        problems.push(`OGL id nwt-tno carries the English statement but licence_language is ${JSON.stringify(nwt.licence_language)}`);
      }
      if (!url.includes(NWT_ENGLISH_HOST)) {
        problems.push(
          `OGL id nwt-tno carries the English statement but licence_url ${JSON.stringify(url)} is not the ` +
            `English ${NWT_ENGLISH_HOST} page — an English statement is refused while the only licence text is French`,
        );
      }
    }
    if (french) {
      if (language !== "fr") {
        problems.push(`OGL id nwt-tno carries the French statement but licence_language is ${JSON.stringify(nwt.licence_language)}`);
      }
      if (!url.includes(NWT_FRENCH_HOST)) {
        problems.push(`OGL id nwt-tno carries the French statement but licence_url ${JSON.stringify(url)} is not the French ${NWT_FRENCH_HOST} page`);
      }
    }
  }
  return problems;
}

export function loadSelection(root = ROOT) {
  return JSON.parse(readFileSync(join(root, SELECTION_PATH), "utf8"));
}

export function loadCorpusAllowlist(root = ROOT) {
  return JSON.parse(readFileSync(join(root, ALLOWLIST_PATH), "utf8"));
}

export function licenceFieldForEngine(engine) {
  if (engine === "CKAN") return "license_id";
  if (engine === "Socrata") return "licenseId";
  return null;
}

/**
 * Read the licence exactly as the portal stores it on the dataset record.
 *
 * CKAN: `license_id` (+ display `license_title`). Socrata: `licenseId` (+ `license.name` display);
 * the latter is the field R378 measured on `/api/views/{id}.json`. `record` must be the object the
 * portal's metadata API returned, never an HTML page or a scraped label.
 */
export function readLicenceField(engine, record, { fieldUrl = null } = {}) {
  const field = licenceFieldForEngine(engine);
  if (!field) throw new Error(`no licence field is defined for engine ${JSON.stringify(engine)}`);
  const base = { field, readFrom: "catalogue_field", fieldUrl };
  if (record === null || typeof record !== "object" || Array.isArray(record)) {
    return { ...base, value: null, title: null };
  }
  if (engine === "CKAN") {
    const raw = record.license_id;
    const value = typeof raw === "string" && raw.trim() !== "" ? raw.trim() : null;
    const title = typeof record.license_title === "string" && record.license_title.trim() !== "" ? record.license_title.trim() : null;
    return { ...base, value, title };
  }
  const raw = record.licenseId;
  const value = typeof raw === "string" && raw.trim() !== "" ? raw.trim() : null;
  const title =
    record.license !== null && typeof record.license === "object" && typeof record.license.name === "string" && record.license.name.trim() !== ""
      ? record.license.name.trim()
      : null;
  return { ...base, value, title };
}

/**
 * Admit or refuse one dataset using only the field value on its catalogue record.
 *
 * A caller that has a licence from anywhere other than the field cannot use this function to admit
 * it: the input is the record, and the id is read from the named field inside it.
 */
export function admitByField({ engine, record, allowlist, fieldUrl = null }) {
  const read = readLicenceField(engine, record, { fieldUrl });
  if (read.value === null) {
    return {
      ...read,
      admitted: false,
      matchedId: null,
      report: allowlist.absent?.report ?? "licence not stated",
      reason: allowlist.absent?.reason ?? "the licence field is absent",
    };
  }
  const admitted = (allowlist.admitted ?? []).find((entry) => entry.id === read.value);
  if (admitted) {
    return {
      ...read,
      admitted: true,
      matchedId: admitted.id,
      licenceLabel: admitted.label ?? read.title ?? admitted.id,
      report: null,
      reason: null,
    };
  }
  const refused = (allowlist.refused ?? []).find((entry) => entry.id === read.value);
  return {
    ...read,
    admitted: false,
    matchedId: null,
    licenceLabel: read.title ?? read.value,
    report: refused?.report ?? "licence not on the allowlist",
    reason: refused?.reason ?? "the licence id is not on the allowlist",
  };
}

/** A licence inferred from a page is explicitly not a licence the corpus admits. */
export function admitInferredPageLicence(allowlist = null) {
  return {
    field: "page",
    readFrom: "page",
    fieldUrl: null,
    value: null,
    title: null,
    admitted: false,
    matchedId: null,
    report: allowlist?.absent?.report ?? "licence not stated",
    reason: "a licence inferred from a page is not the catalogue field and is not admitted",
  };
}

/* -------------------------------------------------------------------------------------------------
 * Parsers — stdlib only
 * ----------------------------------------------------------------------------------------------- */

function titleFromTextRow(row) {
  return row.some((cell) => /[A-Za-z]/.test(String(cell)));
}

/** Pick the header row: the first row with at least two non-empty cells and at least one text cell. */
function headerRowIndex(rows) {
  const limit = Math.min(rows.length, 25);
  for (let i = 0; i < limit; i += 1) {
    const nonEmpty = rows[i].map((cell) => String(cell ?? "").trim()).filter(Boolean);
    if (nonEmpty.length >= 2 && titleFromTextRow(nonEmpty)) return i;
  }
  return rows.findIndex((row) => row.some((cell) => String(cell ?? "").trim() !== ""));
}

function cleanHeaderCells(row) {
  return row.map((cell) => String(cell ?? "").replace(/^\uFEFF/, "").trim()).filter(Boolean);
}

function parseCsvContent(text) {
  const records = parseCsv(text).map((record) => record.cells);
  if (records.length === 0) throw new Error("CSV is empty");
  const index = headerRowIndex(records);
  if (index < 0) throw new Error("CSV has no header row");
  const columns = cleanHeaderCells(records[index]);
  if (columns.length === 0) throw new Error("CSV header row has no column names");
  const dataRows = records.slice(index + 1).filter((row) => row.some((cell) => String(cell ?? "").trim() !== ""));
  return {
    parses: true,
    columns,
    rowCount: dataRows.length,
    sampleRows: dataRows.slice(0, 25),
    parseDetail: `CSV (RFC 4180), header at record ${index + 1}, ${columns.length} columns, ${dataRows.length} data rows`,
  };
}

function extractJsonColumns(value) {
  if (Array.isArray(value)) {
    const keys = [];
    const seen = new Set();
    for (const item of value.slice(0, 50)) {
      if (item === null || typeof item !== "object" || Array.isArray(item)) continue;
      for (const key of Object.keys(item)) {
        if (!seen.has(key)) {
          seen.add(key);
          keys.push(key);
        }
      }
    }
    return { columns: keys, rowCount: value.length, note: "array of records" };
  }
  if (value !== null && typeof value === "object") {
    // A schema document (open.canada.ca recombinant-published-schema): resources[].fields[].id.
    if (Array.isArray(value.resources)) {
      const columns = [];
      const seen = new Set();
      for (const resource of value.resources.slice(0, 20)) {
        if (!resource || !Array.isArray(resource.fields)) continue;
        for (const field of resource.fields) {
          const id = typeof field?.id === "string" ? field.id : null;
          if (id && !seen.has(id)) {
            seen.add(id);
            columns.push(id);
          }
        }
      }
      if (columns.length > 0) return { columns, rowCount: null, note: "schema resources[].fields[].id" };
    }
    // JSON-stat: dataset.dimension keys.
    if (value.dataset && value.dataset.dimension && typeof value.dataset.dimension === "object") {
      return { columns: Object.keys(value.dataset.dimension), rowCount: null, note: "JSON-stat dimension keys" };
    }
    return { columns: Object.keys(value), rowCount: null, note: "object top-level keys" };
  }
  return { columns: [], rowCount: null, note: "scalar JSON" };
}

function parseJsonContent(text, { api = false } = {}) {
  const value = JSON.parse(text);
  const extracted = extractJsonColumns(value);
  if (extracted.columns.length === 0) throw new Error("JSON has no readable columns");
  return {
    parses: true,
    columns: extracted.columns,
    rowCount: extracted.rowCount,
    sampleRows: Array.isArray(value)
      ? value.slice(0, 25).map((item) => (item && typeof item === "object" && !Array.isArray(item) ? Object.values(item).map((v) => (v === null || typeof v === "object" ? "" : String(v))) : [String(item)]))
      : [],
    parseDetail: `${api ? "API JSON response" : "JSON"}, ${extracted.note}, ${extracted.columns.length} columns${extracted.rowCount !== null ? `, ${extracted.rowCount} records` : ""}`,
  };
}

function xmlDecode(text) {
  return String(text)
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(Number.parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(Number.parseInt(dec, 10)));
}

/** Minimal ZIP reader: EOCD + central directory, stored and deflate entries. */
export function readZip(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 22) throw new Error("ZIP is too short");
  let eocd = -1;
  const start = Math.max(0, buffer.length - 22 - 65_535);
  for (let i = buffer.length - 22; i >= start; i -= 1) {
    if (buffer.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error("ZIP has no end-of-central-directory record");
  const count = buffer.readUInt16LE(eocd + 10);
  const centralSize = buffer.readUInt32LE(eocd + 12);
  const centralOffset = buffer.readUInt32LE(eocd + 16);
  if (centralOffset + centralSize > buffer.length) throw new Error("ZIP central directory is outside the file");
  const entries = [];
  let offset = centralOffset;
  for (let i = 0; i < count; i += 1) {
    if (buffer.readUInt32LE(offset) !== 0x02014b50) throw new Error(`ZIP central directory entry ${i} has a bad signature`);
    const method = buffer.readUInt16LE(offset + 10);
    const compressedSize = buffer.readUInt32LE(offset + 20);
    const uncompressedSize = buffer.readUInt32LE(offset + 24);
    const nameLength = buffer.readUInt16LE(offset + 28);
    const extraLength = buffer.readUInt16LE(offset + 30);
    const commentLength = buffer.readUInt16LE(offset + 32);
    const localOffset = buffer.readUInt32LE(offset + 42);
    const name = buffer.subarray(offset + 46, offset + 46 + nameLength).toString("utf8");
    offset += 46 + nameLength + extraLength + commentLength;
    if (compressedSize === 0xffffffff || uncompressedSize === 0xffffffff || localOffset === 0xffffffff) {
      throw new Error("ZIP64 entries are not supported by this reader");
    }
    if (name.endsWith("/")) {
      entries.push({ name, size: 0, directory: true, data: Buffer.alloc(0) });
      continue;
    }
    if (buffer.readUInt32LE(localOffset) !== 0x04034b50) throw new Error(`ZIP local header for ${name} has a bad signature`);
    const localNameLength = buffer.readUInt16LE(localOffset + 26);
    const localExtraLength = buffer.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + localNameLength + localExtraLength;
    const raw = buffer.subarray(dataStart, dataStart + compressedSize);
    let data;
    if (method === 0) data = raw;
    else if (method === 8) data = zlib.inflateRawSync(raw);
    else throw new Error(`ZIP entry ${name} uses unsupported compression method ${method}`);
    entries.push({ name, size: data.length, directory: false, data });
  }
  return entries;
}

function sharedStringsFromXml(xml) {
  if (!xml) return [];
  const strings = [];
  const itemRe = /<(?:[A-Za-z0-9]+:)?si\b[^>]*>([\s\S]*?)<\/(?:[A-Za-z0-9]+:)?si>/g;
  let match;
  while ((match = itemRe.exec(xml)) !== null) {
    const texts = [];
    const textRe = /<(?:[A-Za-z0-9]+:)?t\b[^>]*>([\s\S]*?)<\/(?:[A-Za-z0-9]+:)?t>/g;
    let textMatch;
    while ((textMatch = textRe.exec(match[1])) !== null) texts.push(xmlDecode(textMatch[1]));
    strings.push(texts.join(""));
  }
  return strings;
}

function columnIndexFromRef(ref) {
  const letters = /^([A-Z]+)/i.exec(ref ?? "");
  if (!letters) return null;
  let index = 0;
  for (const char of letters[1].toUpperCase()) index = index * 26 + (char.charCodeAt(0) - 64);
  return index - 1;
}

function rowsFromSheetXml(xml, sharedStrings) {
  const rows = [];
  const rowRe = /<(?:[A-Za-z0-9]+:)?row\b[^>]*>([\s\S]*?)<\/(?:[A-Za-z0-9]+:)?row>/g;
  let rowMatch;
  while ((rowMatch = rowRe.exec(xml)) !== null) {
    const cells = [];
    const cellRe = /<(?:[A-Za-z0-9]+:)?c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/(?:[A-Za-z0-9]+:)?c>)/g;
    let cellMatch;
    let fallbackIndex = 0;
    while ((cellMatch = cellRe.exec(rowMatch[1])) !== null) {
      const attrs = cellMatch[1];
      const body = cellMatch[2] ?? "";
      const ref = /\br="([A-Z]+\d+)"/i.exec(attrs)?.[1] ?? null;
      const index = ref ? columnIndexFromRef(ref) : fallbackIndex;
      fallbackIndex = index + 1;
      if (index === null) continue;
      const type = /\bt="([^"]+)"/.exec(attrs)?.[1] ?? null;
      let value = "";
      if (type === "s") {
        const raw = /<(?:[A-Za-z0-9]+:)?v>([\s\S]*?)<\/(?:[A-Za-z0-9]+:)?v>/.exec(body)?.[1];
        const at = raw === undefined ? -1 : Number.parseInt(raw, 10);
        value = Number.isInteger(at) && at >= 0 && at < sharedStrings.length ? sharedStrings[at] : "";
      } else if (type === "inlineStr" || /<(?:[A-Za-z0-9]+:)?is\b/.test(body)) {
        const texts = [];
        const textRe = /<(?:[A-Za-z0-9]+:)?t\b[^>]*>([\s\S]*?)<\/(?:[A-Za-z0-9]+:)?t>/g;
        let textMatch;
        while ((textMatch = textRe.exec(body)) !== null) texts.push(xmlDecode(textMatch[1]));
        value = texts.join("");
      } else {
        const raw = /<(?:[A-Za-z0-9]+:)?v>([\s\S]*?)<\/(?:[A-Za-z0-9]+:)?v>/.exec(body)?.[1] ?? "";
        value = xmlDecode(raw);
      }
      cells[index] = value;
    }
    rows.push(Array.from(cells, (cell) => (cell === undefined ? "" : cell)));
  }
  return rows;
}

function parseXlsxBuffer(buffer) {
  const entries = readZip(buffer);
  const byName = new Map(entries.map((entry) => [entry.name, entry.data]));
  const sharedStrings = sharedStringsFromXml(byName.get("xl/sharedStrings.xml")?.toString("utf8") ?? "");
  const sheetNames = [...byName.keys()].filter((name) => /^xl\/worksheets\/sheet\d+\.xml$/.test(name)).sort();
  if (sheetNames.length === 0) throw new Error("XLSX has no worksheet");
  const rows = rowsFromSheetXml(byName.get(sheetNames[0]).toString("utf8"), sharedStrings);
  if (rows.length === 0) throw new Error("XLSX worksheet is empty");
  const index = headerRowIndex(rows);
  if (index < 0) throw new Error("XLSX has no header row");
  const columns = cleanHeaderCells(rows[index]);
  if (columns.length === 0) throw new Error("XLSX header row has no column names");
  const dataRows = rows.slice(index + 1).filter((row) => row.some((cell) => String(cell ?? "").trim() !== ""));
  return {
    parses: true,
    columns,
    rowCount: dataRows.length,
    sampleRows: dataRows.slice(0, 25).map((row) => row.slice(0, Math.max(columns.length, row.length))),
    parseDetail: `XLSX (${sheetNames.length} sheet${sheetNames.length === 1 ? "" : "s"}), sheet1 header at row ${index + 1}, ${columns.length} columns, ${dataRows.length} data rows`,
  };
}

function sniffMemberShape(name, data) {
  const lower = String(name ?? "").toLowerCase();
  if (lower.endsWith(".csv") || lower.endsWith(".tsv")) return "csv";
  if (lower.endsWith(".json") || lower.endsWith(".geojson")) return "json";
  if (lower.endsWith(".xlsx")) return "xlsx";
  const head = data.subarray(0, 256).toString("utf8").replace(/^\uFEFF/, "").trimStart();
  if (head.startsWith("{") || head.startsWith("[")) return "json";
  const firstLine = head.split(/\r?\n/)[0] ?? "";
  if (firstLine.includes(",") && /[A-Za-z]/.test(firstLine)) return "csv";
  return null;
}

function parseZipBuffer(buffer) {
  const entries = readZip(buffer);
  const files = entries.filter((entry) => !entry.directory);
  if (files.length === 0) throw new Error("ZIP has no files");
  let parsed = null;
  for (const entry of files) {
    const shape = sniffMemberShape(entry.name, entry.data);
    if (!shape) continue;
    try {
      if (shape === "csv") parsed = { member: entry.name, shape, ...parseCsvContent(entry.data.toString("utf8")) };
      else if (shape === "json") parsed = { member: entry.name, shape, ...parseJsonContent(entry.data.toString("utf8")) };
      else if (shape === "xlsx") parsed = { member: entry.name, shape, ...parseXlsxBuffer(entry.data) };
      if (parsed) break;
    } catch {
      // Try the next member; a zip is parsed only when at least one tabular member parses.
    }
  }
  if (!parsed) throw new Error(`ZIP has ${files.length} member(s) but no parseable CSV/JSON/XLSX member`);
  return {
    parses: true,
    columns: parsed.columns,
    rowCount: parsed.rowCount,
    sampleRows: parsed.sampleRows,
    parseDetail: `ZIP with ${files.length} file(s); first tabular member ${JSON.stringify(parsed.member)} parsed as ${parsed.shape.toUpperCase()} (${parsed.columns.length} columns)`,
    zip: {
      memberCount: files.length,
      members: files.slice(0, 25).map((entry) => ({ name: entry.name, size: entry.size })),
      columnsFrom: parsed.member,
      columnsMemberShape: parsed.shape,
    },
  };
}

/* -------------------------------------------------------------------------------------------------
 * PII verdict — deterministic names + sample shapes, no cell values retained
 * ----------------------------------------------------------------------------------------------- */

const STRONG_COLUMN_PII = [
  ["email", /(^|[_\s-])(e-?mail|email_?address|contact_?email)([_\s-]|$)/i],
  ["phone", /(^|[_\s-])(phone|telephone|mobile|cell_?number|fax)([_\s-]|$)/i],
  ["address", /(home_?address|street_?address|mailing_?address|postal_?address|^address$|_address$)/i],
  ["government_id", /(^|[_\s-])(ssn|social_?security|national_?id|tax_?id|passport|drivers?_?licen[cs]e)([_\s-]|$)/i],
  ["date_of_birth", /(date_?of_?birth|birth_?date|^dob$|_dob$)/i],
  ["person_name", /(first_?name|last_?name|full_?name|owner_?name|employee_?name|patient_?name|contact_?name|customer_?name|holder_?name|claimant_?name|payee_?name|person_?name|applicant_?name|resident_?name)/i],
  ["financial_account", /(bank_?account|credit_?card|^iban$|_iban$|routing_?number)/i],
];

const WEAK_COLUMN_PII = [
  [
    "possible_name_field",
    /^(?:name|(?:contractor|supplier|vendor|provider|seller|buyer|member|author|creator|contact|full|display|preferred|christian|family|middle|given|surname|maiden)_name)$/i,
  ],
];

const VALUE_PII = [
  ["email_value", /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/i],
  ["ssn_value", /\b\d{3}-\d{2}-\d{4}\b/],
  ["phone_value", /\b(?:\+?1[\s.-]?)?\(?\d{3}\)?[\s.-]\d{3}[\s.-]\d{4}\b/],
  ["labelled_person_name", /(?:employee|owner|patient|claimant|applicant|resident)[ _-]?name\s*:/i],
];

/**
 * Classify PII from column names and the shapes of up to 25 sample rows.
 * The result records the matched column/pattern names only — never a cell value.
 */
export function classifyPii(columns, sampleRows = []) {
  const matchedColumns = [];
  const matchedValuePatterns = [];
  let strong = false;
  let weak = false;
  for (const column of columns ?? []) {
    const name = String(column ?? "");
    const strongHit = STRONG_COLUMN_PII.find(([, pattern]) => pattern.test(name));
    if (strongHit) {
      strong = true;
      matchedColumns.push({ column: name, category: strongHit[0] });
      continue;
    }
    const weakHit = WEAK_COLUMN_PII.find(([, pattern]) => pattern.test(name));
    if (weakHit) {
      weak = true;
      matchedColumns.push({ column: name, category: `possible_${weakHit[0]}` });
    }
  }
  const seenPatterns = new Set();
  for (const row of (sampleRows ?? []).slice(0, 25)) {
    for (const cell of row ?? []) {
      const text = String(cell ?? "");
      if (text === "" || text.length > 2_000) continue;
      for (const [label, pattern] of VALUE_PII) {
        if (!seenPatterns.has(label) && pattern.test(text)) {
          seenPatterns.add(label);
          matchedValuePatterns.push(label);
          if (label !== "phone_value") strong = true;
        }
      }
    }
  }
  const verdict = strong ? "pii_detected" : weak ? "possible_pii" : "none_detected";
  return {
    verdict,
    matchedColumns,
    matchedValuePatterns,
    sampleRowsScanned: Math.min((sampleRows ?? []).length, 25),
    method: "deterministic column-name patterns plus sample-value shape patterns; matched names/pattern labels only, no values retained",
  };
}

/* -------------------------------------------------------------------------------------------------
 * Analysis entry point
 * ----------------------------------------------------------------------------------------------- */

export function analyzeSource({ buffer, shape, contentType = null }) {
  const bytes = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer);
  const base = { shape, sizeBytes: bytes.length, contentType };
  try {
    let parsed;
    if (shape === "csv") parsed = parseCsvContent(bytes.toString("utf8"));
    else if (shape === "json") parsed = parseJsonContent(bytes.toString("utf8"));
    else if (shape === "api") parsed = parseJsonContent(bytes.toString("utf8"), { api: true });
    else if (shape === "xlsx") parsed = parseXlsxBuffer(bytes);
    else if (shape === "zip") parsed = parseZipBuffer(bytes);
    else throw new Error(`unsupported shape ${JSON.stringify(shape)}`);
    const pii = classifyPii(parsed.columns, parsed.sampleRows);
    return {
      ...base,
      parses: true,
      parseDetail: parsed.parseDetail,
      columns: parsed.columns,
      rowCount: parsed.rowCount ?? null,
      pii,
      ...(parsed.zip ? { zip: parsed.zip } : {}),
    };
  } catch (error) {
    return {
      ...base,
      parses: false,
      parseDetail: error instanceof Error ? error.message : String(error),
      columns: [],
      rowCount: null,
      pii: {
        verdict: "none_detected",
        matchedColumns: [],
        matchedValuePatterns: [],
        sampleRowsScanned: 0,
        method: "not classified because the source did not parse",
      },
    };
  }
}

/* -------------------------------------------------------------------------------------------------
 * Validation and summary (the offline guard's rules)
 * ----------------------------------------------------------------------------------------------- */

const ISO_DATE = /^\d{4}-\d{2}-\d{2}/;
const HEX_ADDRESS = /^0x[0-9a-fA-F]{40}$/;
const USDC_BASE = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";

function isHttpUrl(value) {
  if (typeof value !== "string") return false;
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:";
  } catch {
    return false;
  }
}

export function summarizeCorpus(rows) {
  const shapes = Object.fromEntries(SHAPES.map((shape) => [shape, 0]));
  const pii = Object.fromEntries(PII_VERDICTS.map((verdict) => [verdict, 0]));
  const portals = new Map();
  let parses = 0;
  let failsToParse = 0;
  for (const row of rows ?? []) {
    if (row?.shape in shapes) shapes[row.shape] += 1;
    const verdict = row?.analysis?.pii?.verdict;
    if (verdict in pii) pii[verdict] += 1;
    if (row?.analysis?.parses === true) parses += 1;
    if (row?.analysis?.parses === false) failsToParse += 1;
    if (row?.portal) portals.set(row.portal, (portals.get(row.portal) ?? 0) + 1);
  }
  return {
    sources: (rows ?? []).length,
    admitted: (rows ?? []).filter((row) => row?.licence?.admitted === true).length,
    portalsCovered: portals.size,
    portalCounts: Object.fromEntries([...portals.entries()].sort(([a], [b]) => a.localeCompare(b))),
    shapes,
    parses,
    failsToParse,
    pii,
  };
}

/**
 * Validate a committed wave-one artefact. Returns a list of problems (empty = valid).
 * Every rule #1263 names is enforced here, and the licence rules are independent of the
 * dataset content: a row can only be admitted through `licence.readFrom === "catalogue_field"`.
 */
export function validateCorpusScan(scan, allowlist) {
  const problems = [];
  const fail = (message) => problems.push(message);
  if (scan === null || typeof scan !== "object" || Array.isArray(scan)) return ["artefact is not an object"];
  if (scan.schemaVersion !== SCHEMA_VERSION) fail(`schemaVersion must be ${SCHEMA_VERSION}`);
  if (scan.row !== "#1263") fail('row must be "#1263"');
  if (scan.wave !== WAVE) fail(`wave must be ${WAVE}`);
  if (!ISO_DATE.test(scan.scannedAt ?? "")) fail("scannedAt must be an ISO date");
  if (!Array.isArray(scan.sources)) return [...problems, "sources must be an array"];
  if (scan.sources.length !== SOURCE_COUNT) fail(`wave one must hold ${SOURCE_COUNT} sources, found ${scan.sources.length}`);

  const admittedIds = new Set((allowlist?.admitted ?? []).map((entry) => entry.id));
  const refusedIds = new Set((allowlist?.refused ?? []).map((entry) => entry.id));
  const seenIds = new Set();

  for (const row of scan.sources) {
    const label = row?.id ?? "(no id)";
    if (!row || typeof row !== "object") {
      fail("a source row is not an object");
      continue;
    }
    if (!row.id) fail("a source row has no id");
    else if (seenIds.has(row.id)) fail(`${label}: duplicate source id`);
    else seenIds.add(row.id);
    if (!PORTAL_IDS.includes(row.portal)) fail(`${label}: portal ${JSON.stringify(row.portal)} is not one of the eight portals`);
    const portal = PORTALS.find((entry) => entry.id === row.portal);
    if (portal) {
      if (row.engine !== portal.engine) fail(`${label}: engine ${JSON.stringify(row.engine)} does not match ${portal.id} (${portal.engine})`);
    }
    if (!isHttpUrl(row.url)) fail(`${label}: source url is not http(s)`);
    if (typeof row.title !== "string" || row.title.trim() === "") fail(`${label}: missing title`);
    if (!/^[0-9a-f]{64}$/.test(row.sha256 ?? "")) fail(`${label}: missing sha256 of the source bytes`);

    // ---- licence: field only, allowlist admitted ----
    const licence = row.licence;
    if (!licence || typeof licence !== "object") {
      fail(`${label}: missing licence record`);
    } else {
      const expectedField = portal ? portal.licenceField : licenceFieldForEngine(row.engine);
      if (licence.readFrom !== "catalogue_field") {
        fail(`${label}: licence readFrom must be "catalogue_field" (found ${JSON.stringify(licence.readFrom)}) — a licence inferred from a page is refused`);
      }
      if (licence.field !== expectedField) {
        fail(`${label}: licence field must be ${JSON.stringify(expectedField)} for ${row.engine}, found ${JSON.stringify(licence.field)}`);
      }
      if (typeof licence.value !== "string" || licence.value.trim() === "") {
        fail(`${label}: licence field value is missing or empty — "licence not stated" is refused, not admitted`);
      } else {
        if (refusedIds.has(licence.value)) fail(`${label}: refused licence id ${JSON.stringify(licence.value)} was admitted`);
        if (!admittedIds.has(licence.value)) fail(`${label}: licence id ${JSON.stringify(licence.value)} is not on the admitted allowlist`);
        if (licence.admitted !== true) fail(`${label}: licence.admitted must be true for an admitted source`);
        if (licence.matchedId !== licence.value) fail(`${label}: licence.matchedId ${JSON.stringify(licence.matchedId)} does not match the field value ${JSON.stringify(licence.value)}`);
      }
      if (!isHttpUrl(licence.fieldUrl)) fail(`${label}: licence.fieldUrl must be the metadata URL the field was read from`);
      for (const forbidden of ["inferredFromPage", "inferredFrom", "fromPage", "pageLicence", "pageLicenceText", "pageText"]) {
        if (licence[forbidden] !== undefined && licence[forbidden] !== null && licence[forbidden] !== false) {
          fail(`${label}: licence carries ${forbidden}; a page-inferred licence is not admitted`);
        }
      }
    }

    // ---- shape, size, parse, columns, PII ----
    if (!SHAPES.includes(row.shape)) fail(`${label}: shape ${JSON.stringify(row.shape)} is not one of ${SHAPES.join(", ")}`);
    const analysis = row.analysis;
    if (!analysis || typeof analysis !== "object") {
      fail(`${label}: missing analysis`);
    } else {
      if (analysis.shape !== row.shape) fail(`${label}: analysis.shape ${JSON.stringify(analysis.shape)} disagrees with row shape ${JSON.stringify(row.shape)}`);
      if (!Number.isInteger(analysis.sizeBytes) || analysis.sizeBytes <= 0) fail(`${label}: analysis.sizeBytes must be a positive integer`);
      if (!row.fetch || row.fetch.bytes !== analysis.sizeBytes) fail(`${label}: fetch.bytes ${JSON.stringify(row.fetch?.bytes)} disagrees with analysis.sizeBytes ${JSON.stringify(analysis.sizeBytes)}`);
      if (analysis.parses !== true) fail(`${label}: source did not parse (${analysis.parseDetail ?? "no detail"})`);
      if (!Array.isArray(analysis.columns) || analysis.columns.length === 0) fail(`${label}: parses=true requires at least one column`);
      if (analysis.columns?.some((column) => typeof column !== "string" || column.trim() === "")) fail(`${label}: a column name is empty or not text`);
      if (!PII_VERDICTS.includes(analysis.pii?.verdict)) fail(`${label}: PII verdict ${JSON.stringify(analysis.pii?.verdict)} is not one of ${PII_VERDICTS.join(", ")}`);
      if (!Array.isArray(analysis.pii?.matchedColumns)) fail(`${label}: PII verdict needs matchedColumns (possibly empty)`);
      if (row.shape === "zip") {
        if (!analysis.zip || !Number.isInteger(analysis.zip.memberCount) || analysis.zip.memberCount < 1) fail(`${label}: ZIP analysis must record its member count`);
      }
    }

    // ---- endpoint answers ----
    const answers = row.endpointAnswers;
    if (!answers || typeof answers !== "object") {
      fail(`${label}: missing endpointAnswers`);
    } else {
      const source = answers.source;
      if (!source || source.status !== 200) fail(`${label}: source fetch did not answer 200`);
      if (!source || source.bytes !== analysis?.sizeBytes) fail(`${label}: source answer bytes disagree with the analysed size`);
      const inspect = answers.mintInspect;
      if (!inspect || inspect.httpStatus !== 200 || inspect.ok !== true) fail(`${label}: mint inspect answer is not ok`);
      if (inspect) {
        if (inspect.status !== 200) fail(`${label}: mint inspect recorded source status ${JSON.stringify(inspect.status)}, expected 200`);
        if (!Number.isInteger(inspect.bytes) || inspect.bytes <= 0) fail(`${label}: mint inspect recorded no bytes`);
        if (inspect.bytes > 262_144) fail(`${label}: mint inspect read ${inspect.bytes} bytes, above the 256 KB body cap`);
        if (!["html", "json", "text", "binary"].includes(inspect.bodyKind)) fail(`${label}: mint inspect bodyKind ${JSON.stringify(inspect.bodyKind)} is not a known kind`);
      }
      const minted = answers.minted;
      if (!minted || minted.status !== 402 || minted.challenged !== true) fail(`${label}: minted endpoint did not answer a readable 402 challenge`);
      if (minted) {
        if (minted.x402Version !== 2) fail(`${label}: minted challenge x402Version must be 2`);
        if (minted.network !== "eip155:8453") fail(`${label}: minted challenge network must be eip155:8453`);
        if (String(minted.asset).toLowerCase() !== USDC_BASE.toLowerCase()) fail(`${label}: minted challenge asset must be Base USDC`);
        if (!HEX_ADDRESS.test(minted.payTo ?? "")) fail(`${label}: minted challenge payTo is not a 20-byte address`);
        if (!/^\d+$/.test(String(minted.amountAtomic ?? ""))) fail(`${label}: minted challenge amountAtomic must be an integer string`);
        if (inspect?.payTo && minted.payTo && String(minted.payTo).toLowerCase() !== String(inspect.payTo).toLowerCase()) fail(`${label}: minted challenge payTo disagrees with mint inspect payTo`);
        if (inspect?.price?.priceMicroUsd !== undefined && String(minted.amountAtomic) !== String(inspect.price.priceMicroUsd)) fail(`${label}: minted challenge amount disagrees with mint inspect price`);
      }
    }
  }

  // ---- coverage: all ten sources, all five shapes ----
  const summary = summarizeCorpus(scan.sources);
  for (const shape of SHAPES) {
    if ((summary.shapes[shape] ?? 0) < 1) fail(`wave one covers no source of shape ${shape}`);
  }
  if (summary.admitted !== scan.sources.length) fail(`only ${summary.admitted} of ${scan.sources.length} sources are admitted by their field`);
  if (scan.summary) {
    for (const key of ["sources", "admitted", "portalsCovered", "parses", "failsToParse"]) {
      if (scan.summary[key] !== summary[key]) fail(`summary.${key}=${JSON.stringify(scan.summary[key])} does not re-derive (${JSON.stringify(summary[key])})`);
    }
    for (const shape of SHAPES) {
      if ((scan.summary.shapes?.[shape] ?? -1) !== summary.shapes[shape]) fail(`summary.shapes.${shape} does not re-derive`);
    }
    for (const verdict of PII_VERDICTS) {
      if ((scan.summary.pii?.[verdict] ?? -1) !== summary.pii[verdict]) fail(`summary.pii.${verdict} does not re-derive`);
    }
  }
  return problems;
}
