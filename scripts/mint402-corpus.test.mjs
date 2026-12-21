/**
 * Offline tests for #1263: the wave-one corpus admits a source only on its licence FIELD, parses
 * CSV/JSON/XLSX/ZIP without a dependency, records PII from names/shapes without values, and the
 * guard refuses a page-inferred or absent licence.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import {
  ALLOWLIST_PATH,
  ARTEFACT_PATH,
  NWT_ENGLISH_STATEMENT,
  NWT_FRENCH_STATEMENT,
  OGL_ADMITTED,
  PORTAL_IDS,
  SHAPES,
  admitByField,
  admitInferredPageLicence,
  analyzeSource,
  classifyPii,
  loadCorpusAllowlist,
  oglInstrumentProblems,
  readLicenceField,
  readZip,
  validateCorpusScan,
} from "./lib/mint402-corpus.mjs";
import { checkMint402Corpus, mutationProblems } from "./check-mint402-corpus.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const allowlist = loadCorpusAllowlist(ROOT);

/** Build a stored (uncompressed) ZIP in memory so the ZIP/XLSX reader has a fixture with no network. */
function storedZip(entries) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const [name, data] of entries) {
    const nameBytes = Buffer.from(name, "utf8");
    const bytes = Buffer.isBuffer(data) ? data : Buffer.from(data, "utf8");
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0, 6);
    local.writeUInt16LE(0, 8);
    local.writeUInt32LE(bytes.length, 18);
    local.writeUInt32LE(bytes.length, 22);
    local.writeUInt16LE(nameBytes.length, 26);
    locals.push(local, nameBytes, bytes);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt32LE(bytes.length, 20);
    central.writeUInt32LE(bytes.length, 24);
    central.writeUInt16LE(nameBytes.length, 28);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, nameBytes);
    offset += local.length + nameBytes.length + bytes.length;
  }
  const centralBuffer = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralBuffer.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, centralBuffer, eocd]);
}

test("the licence is read from the portal field and only the field", () => {
  assert.deepEqual(readLicenceField("CKAN", { license_id: "uk-ogl", license_title: "UK OGL" }).value, "uk-ogl");
  assert.equal(readLicenceField("CKAN", { license_id: "uk-ogl" }).field, "license_id");
  assert.equal(readLicenceField("Socrata", { licenseId: "PDDL", license: { name: "PDDL" } }).value, "PDDL");
  assert.equal(readLicenceField("Socrata", { licenseId: "PDDL" }).field, "licenseId");

  // Socrata's human `license` object is not the id field; with licenseId absent the source is refused.
  const socrataNoId = admitByField({ engine: "Socrata", record: { license: { name: "Creative Commons Attribution 4.0" } }, allowlist });
  assert.equal(socrataNoId.admitted, false);
  assert.equal(socrataNoId.value, null);
  assert.equal(socrataNoId.readFrom, "catalogue_field");
  assert.equal(socrataNoId.report, "licence not stated");

  // A CKAN license_title alone is a display label, not license_id.
  const ckanTitleOnly = admitByField({ engine: "CKAN", record: { license_title: "Creative Commons Attribution" }, allowlist });
  assert.equal(ckanTitleOnly.admitted, false);
  assert.equal(ckanTitleOnly.report, "licence not stated");
});

test("admission is one allowlist lookup; SEE_TERMS_OF_USE, notspecified and unknown ids are refused", () => {
  const admitted = admitByField({ engine: "CKAN", record: { license_id: "CC-BY-4.0" }, allowlist, fieldUrl: "https://example.test/api" });
  assert.equal(admitted.admitted, true);
  assert.equal(admitted.matchedId, "CC-BY-4.0");
  assert.equal(admitted.readFrom, "catalogue_field");

  for (const [engine, record, pattern] of [
    ["Socrata", { licenseId: "SEE_TERMS_OF_USE" }, /licence not stated/],
    ["CKAN", { license_id: "notspecified" }, /licence not stated/],
    ["CKAN", { license_id: null }, /licence not stated/],
    ["Socrata", { licenseId: "" }, /licence not stated/],
    ["CKAN", { license_id: "MIT" }, /not on the allowlist/],
  ]) {
    const result = admitByField({ engine, record, allowlist });
    assert.equal(result.admitted, false, `${engine} ${JSON.stringify(record)} must be refused`);
    assert.match(result.report, pattern);
  }

  // A licence inferred from a page has its own refusal and never admits anything.
  const page = admitInferredPageLicence(allowlist);
  assert.equal(page.admitted, false);
  assert.equal(page.readFrom, "page");
  assert.match(page.reason, /inferred from a page/);
});

test("CSV parses header after title rows and records columns without storing values", () => {
  const csv = "Title,,,,,,\n,,,,,,\nName,Email,Amount,Region\nJane,jane@example.test,10,North\nBob,,20,South\n";
  const analysis = analyzeSource({ buffer: Buffer.from(csv), shape: "csv", contentType: "text/csv" });
  assert.equal(analysis.parses, true);
  assert.deepEqual(analysis.columns, ["Name", "Email", "Amount", "Region"]);
  assert.equal(analysis.rowCount, 2);
  assert.equal(analysis.pii.verdict, "pii_detected");
  assert.ok(analysis.pii.matchedColumns.some((entry) => entry.column === "Email"));
  assert.ok(analysis.pii.matchedColumns.some((entry) => entry.column === "Name"));
  assert.equal(JSON.stringify(analysis).includes("jane@example.test"), false, "a cell value must not be stored");
});

test("JSON parses records, schema documents and JSON-stat into columns", () => {
  const records = analyzeSource({ buffer: Buffer.from('[{"id":"1","count":"2"},{"id":"3","extra":"4"}]'), shape: "json" });
  assert.equal(records.parses, true);
  assert.deepEqual(records.columns, ["id", "count", "extra"]);
  assert.equal(records.rowCount, 2);

  const schema = analyzeSource({
    buffer: Buffer.from(JSON.stringify({ resources: [{ fields: [{ id: "ref_number" }, { id: "name" }] }] })),
    shape: "json",
  });
  assert.deepEqual(schema.columns, ["ref_number", "name"]);

  const jsonStat = analyzeSource({
    buffer: Buffer.from(JSON.stringify({ dataset: { dimension: { STATISTIC: {}, Year: {} } } })),
    shape: "json",
  });
  assert.deepEqual(jsonStat.columns, ["STATISTIC", "Year"]);
});

test("ZIP parses a tabular member and XLSX parses inline and shared strings", () => {
  const zip = storedZip([
    ["folder/", ""],
    ["data/table.csv", "Code,Label\nA,Alpha\n"],
  ]);
  const parsedZip = analyzeSource({ buffer: zip, shape: "zip" });
  assert.equal(parsedZip.parses, true);
  assert.deepEqual(parsedZip.columns, ["Code", "Label"]);
  assert.equal(parsedZip.zip.memberCount, 1);
  assert.equal(parsedZip.zip.columnsFrom, "data/table.csv");
  assert.equal(readZip(zip).length, 2);

  const sharedStrings = `<?xml version="1.0"?><sst xmlns="x"><si><t>Column Name</t></si><si><t>Format</t></si><si><t>County</t></si><si><t>Text</t></si></sst>`;
  const sheet = `<?xml version="1.0"?><worksheet xmlns="x"><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c></row><row r="2"><c r="A2" t="s"><v>2</v></c><c r="B2" t="s"><v>3</v></c></row></sheetData></worksheet>`;
  const xlsx = storedZip([
    ["xl/sharedStrings.xml", sharedStrings],
    ["xl/worksheets/sheet1.xml", sheet],
  ]);
  const parsedXlsx = analyzeSource({ buffer: xlsx, shape: "xlsx" });
  assert.equal(parsedXlsx.parses, true);
  assert.deepEqual(parsedXlsx.columns, ["Column Name", "Format"]);
  assert.equal(parsedXlsx.rowCount, 1);

  const inlineSheet = `<x:worksheet xmlns:x="x"><x:sheetData><x:row r="1"><x:c r="A1" t="inlineStr"><x:is><x:t>ID</x:t></x:is></x:c><x:c r="B1" t="inlineStr"><x:is><x:t>Value</x:t></x:is></x:c></x:row><x:row r="2"><x:c r="A2" t="n"><x:v>1</x:v></x:c><x:c r="B2" t="inlineStr"><x:is><x:t>ok</x:t></x:is></x:c></x:row></x:sheetData></x:worksheet>`;
  const parsedPrefixed = analyzeSource({
    buffer: storedZip([["xl/worksheets/sheet1.xml", inlineSheet]]),
    shape: "xlsx",
  });
  assert.equal(parsedPrefixed.parses, true);
  assert.deepEqual(parsedPrefixed.columns, ["ID", "Value"]);
});

test("PII verdict distinguishes none, possible and detected without keeping values", () => {
  assert.equal(classifyPii(["id", "amount"]).verdict, "none_detected");
  assert.equal(classifyPii(["contractor_name", "fiscal_year"]).verdict, "possible_pii");
  const detected = classifyPii(["Contact Email"], [["opendata@example.test"]]);
  assert.equal(detected.verdict, "pii_detected");
  assert.ok(detected.matchedColumns.some((entry) => entry.category === "email"));
  assert.ok(detected.matchedValuePatterns.includes("email_value"));
  assert.equal(JSON.stringify(detected).includes("opendata@example.test"), false);
});

test("the committed wave-one artefact passes the guard and covers the shapes", () => {
  const artefact = JSON.parse(readFileSync(join(ROOT, ARTEFACT_PATH), "utf8"));
  assert.deepEqual(validateCorpusScan(artefact, allowlist), []);
  const result = checkMint402Corpus();
  assert.equal(result.code, 0, result.problems.join("; "));
  assert.equal(artefact.sources.length, 10);
  for (const shape of SHAPES) assert.ok(artefact.summary.shapes[shape] >= 1, `missing shape ${shape}`);
  assert.ok(artefact.summary.portalsCovered >= 5);
  for (const row of artefact.sources) {
    assert.equal(row.licence.readFrom, "catalogue_field");
    assert.equal(row.licence.admitted, true);
    assert.ok(PORTAL_IDS.includes(row.portal));
    assert.ok(row.analysis.parses && row.analysis.columns.length > 0);
    assert.equal(row.endpointAnswers.minted.status, 402);
    assert.equal(row.endpointAnswers.minted.challenged, true);
  }
});

test("mutations prove the guard refuses page-inferred licences and bad endpoints", () => {
  const artefact = JSON.parse(readFileSync(join(ROOT, ARTEFACT_PATH), "utf8"));
  assert.deepEqual(mutationProblems(artefact, allowlist), []);
});

test("the eight OGLs are recorded as eight instruments with version, governing law, courts and own statements", () => {
  assert.deepEqual(oglInstrumentProblems(allowlist), []);
  const statements = new Set();
  for (const id of OGL_ADMITTED) {
    const entry = allowlist.admitted.find((row) => row.id === id);
    assert.ok(entry, `missing ${id}`);
    assert.equal(typeof entry.licence_version, "string");
    assert.equal(typeof entry.licence_version_sentence, "string");
    assert.equal(typeof entry.governing_law, "string");
    assert.ok("courts" in entry);
    assert.equal(typeof entry.licence_language, "string");
    if (id === "uk-ogl") {
      assert.equal(entry.licence_version, "3.0");
      assert.match(entry.standard_attribution, /v3\.0/);
      assert.equal(entry.courts, null);
    } else {
      assert.doesNotMatch(entry.standard_attribution, /v3\.0/i);
      assert.equal(typeof entry.courts, "string");
      assert.ok(entry.courts.includes("courts of"));
    }
    statements.add(entry.standard_attribution);
  }
  assert.equal(statements.size, OGL_ADMITTED.length, "the eight OGLs must not share one attribution statement");
  assert.equal(allowlist.admitted.find((row) => row.id === "nwt-tno").standard_attribution, NWT_ENGLISH_STATEMENT);
  assert.equal(NWT_FRENCH_STATEMENT, "Contient des renseignements visés par la licence du gouvernement ouvert des Territoires du Nord-Ouest.");
});

test("the OGL guard refuses a missing instrument field, one shared OGL v3.0 label, and English NWT on a French-only text", () => {
  for (const field of ["licence_version", "governing_law", "courts"]) {
    const missing = structuredClone(allowlist);
    delete missing.admitted.find((entry) => entry.id === "ab-ogla")[field];
    assert.ok(
      oglInstrumentProblems(missing).some((problem) => problem.includes("ab-ogla") && problem.includes(field)),
      `a missing ${field} must fail`,
    );
  }

  const shared = structuredClone(allowlist);
  for (const id of OGL_ADMITTED) {
    const entry = shared.admitted.find((row) => row.id === id);
    entry.label = "OGL v3.0";
    entry.standard_attribution = "Contains public sector information licensed under the Open Government Licence v3.0.";
  }
  const sharedProblems = oglInstrumentProblems(shared);
  assert.ok(sharedProblems.some((problem) => /share one|v3\.0/i.test(problem)), sharedProblems.join("; "));

  const frenchOnly = structuredClone(allowlist);
  const nwt = frenchOnly.admitted.find((row) => row.id === "nwt-tno");
  nwt.licence_url = "https://www.gov.nt.ca/en/open-government-licence-northwest-territories";
  nwt.licence_language = "fr";
  nwt.standard_attribution = NWT_ENGLISH_STATEMENT;
  assert.ok(
    oglInstrumentProblems(frenchOnly).some((problem) => /nwt-tno.*English.*French|French/i.test(problem)),
    "an English NWT statement while only the French text is served must fail",
  );

  const frenchOk = structuredClone(allowlist);
  const nwtFrench = frenchOk.admitted.find((row) => row.id === "nwt-tno");
  nwtFrench.licence_url = "https://www.gov.nt.ca/en/licence-de-gouvernement-ouvert-des-territoires-du-nord-ouest";
  nwtFrench.licence_language = "fr";
  nwtFrench.standard_attribution = NWT_FRENCH_STATEMENT;
  assert.deepEqual(oglInstrumentProblems(frenchOk), []);
});
