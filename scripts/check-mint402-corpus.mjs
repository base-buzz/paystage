#!/usr/bin/env node
/**
 * #1263 offline guard for the wave-one mint402 corpus artefact.
 *
 * It re-reads `docs/state/mint402-corpus-wave-one.json`, the selection manifest and the licence
 * allowlist snapshot, then requires:
 *   - ten sources from the eight portals, covering CSV, JSON, XLSX, ZIP and an existing API;
 *   - every source admitted by its portal's licence FIELD (CKAN `license_id`, Socrata `licenseId`)
 *     and on the admitted allowlist — a page-inferred licence, an absent field, `SEE_TERMS_OF_USE`
 *     or `notspecified` is red;
 *   - shape, size, parsable, columns and a PII verdict on every row;
 *   - endpoint answers: source 200, mint inspect ok, minted endpoint answered a readable 402
 *     challenge carrying the inspect price and payTo;
 *   - the summary re-derives from the rows.
 *
 * The rule is exercised by mutation inside the check: a guard that cannot fail is decoration.
 * Exit 0 valid · 1 a problem · 2 missing/unreadable input.
 */
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import {
  ALLOWLIST_PATH,
  ARTEFACT_PATH,
  OGL_ADMITTED,
  PORTAL_IDS,
  SHAPES,
  SELECTION_PATH,
  oglInstrumentProblems,
  validateCorpusScan,
} from "./lib/mint402-corpus.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

function readJson(relativePath) {
  try {
    return { ok: true, value: JSON.parse(readFileSync(join(ROOT, relativePath), "utf8")) };
  } catch (error) {
    return { ok: false, error: `${relativePath}: ${error instanceof Error ? error.message : String(error)}` };
  }
}

export function checkMint402Corpus({ scan, selection, allowlist } = {}) {
  const loadedScan = scan ?? readJson(ARTEFACT_PATH);
  const loadedSelection = selection ?? readJson(SELECTION_PATH);
  const loadedAllowlist = allowlist ?? readJson(ALLOWLIST_PATH);
  const unavailable = [loadedScan, loadedSelection, loadedAllowlist].filter((item) => item && item.ok === false);
  if (unavailable.length > 0) {
    return { code: 2, unreadable: unavailable.map((item) => item.error), problems: [] };
  }
  const artefact = scan ?? loadedScan.value;
  const manifest = selection ?? loadedSelection.value;
  const doc = allowlist ?? loadedAllowlist.value;

  const problems = validateCorpusScan(artefact, doc);

  // The artefact must be the selected wave, not a different ten that happens to pass.
  if (!Array.isArray(manifest?.sources) || manifest.sources.length === 0) {
    problems.push("selection manifest has no sources");
  } else {
    if (manifest.sources.length !== artefact.sources?.length) {
      problems.push(`selection holds ${manifest.sources.length} sources, artefact holds ${artefact.sources?.length ?? 0}`);
    }
    const byId = new Map((artefact.sources ?? []).map((row) => [row.id, row]));
    for (const selected of manifest.sources) {
      const row = byId.get(selected.id);
      if (!row) {
        problems.push(`selected source ${selected.id} is missing from the artefact`);
        continue;
      }
      if (row.url !== selected.url) problems.push(`${selected.id}: artefact url differs from the selection`);
      if (row.portal !== selected.portal) problems.push(`${selected.id}: artefact portal differs from the selection`);
      if (row.shape !== selected.shape) problems.push(`${selected.id}: artefact shape differs from the selection`);
    }
    const manifestPortals = [...new Set(manifest.sources.map((source) => source.portal))];
    for (const portal of manifestPortals) if (!PORTAL_IDS.includes(portal)) problems.push(`selection names unknown portal ${portal}`);
  }
  if (!Array.isArray(manifest?.portals) || manifest.portals.length !== 8) {
    problems.push(`selection must name all eight portals, found ${manifest?.portals?.length ?? 0}`);
  }
  if (!Array.isArray(manifest?.excludedPortals)) problems.push("selection must record excludedPortals (possibly empty)");
  for (const excluded of manifest?.excludedPortals ?? []) {
    if (!PORTAL_IDS.includes(excluded.portal)) problems.push(`excluded portal ${excluded.portal} is not one of the eight`);
    if (!excluded.reason) problems.push(`excluded portal ${excluded.portal} has no reason`);
  }

  // Allowlist snapshot sanity: the refused ids cannot be admitted and the allowlist counts must hold.
  const admittedIds = new Set((doc?.admitted ?? []).map((entry) => entry.id));
  const refusedIds = new Set((doc?.refused ?? []).map((entry) => entry.id));
  for (const id of ["SEE_TERMS_OF_USE", "notspecified"]) {
    if (!refusedIds.has(id)) problems.push(`allowlist snapshot does not refuse ${id}`);
    if (admittedIds.has(id)) problems.push(`allowlist snapshot admits ${id}`);
  }
  for (const id of ["uk-ogl", "ca-ogl-lgo", "CC-BY-4.0", "cc-by", "odc-by", "PDDL", "PUBLIC_DOMAIN"]) {
    if (!admittedIds.has(id)) problems.push(`allowlist snapshot is missing admitted id ${id}`);
  }
  if ((doc?.admitted ?? []).length !== 23) problems.push(`allowlist snapshot has ${doc?.admitted?.length ?? 0} admitted ids, expected 23`);
  if ((doc?.refused ?? []).length !== 2) problems.push(`allowlist snapshot has ${doc?.refused?.length ?? 0} refused ids, expected 2`);
  problems.push(...oglInstrumentProblems(doc));

  return { code: problems.length ? 1 : 0, problems, artefact, manifest, allowlist: doc };
}

/** The rules, exercised by mutation; every mutation must produce the named failure. */
export function mutationProblems(artefact, doc) {
  const problems = [];
  if (!artefact?.sources?.length) return ["cannot exercise mutations: artefact has no sources"];
  const clone = () => structuredClone(artefact);
  const expectProblem = (name, mutated, pattern) => {
    const found = validateCorpusScan(mutated, doc);
    if (!found.some((problem) => pattern.test(problem))) {
      problems.push(`mutation ${name} stopped biting (expected ${pattern}, got ${JSON.stringify(found.slice(0, 3))})`);
    }
  };
  const row = artefact.sources[0];
  const socrata = artefact.sources.find((source) => source.engine === "Socrata");

  const pageLicence = clone();
  pageLicence.sources[0].licence.readFrom = "page";
  pageLicence.sources[0].licence.inferredFromPage = "CC-BY-4.0 on the landing page";
  expectProblem("page-inferred licence", pageLicence, /inferred from a page|catalogue_field/);

  const refused = clone();
  refused.sources[0].licence.value = "SEE_TERMS_OF_USE";
  refused.sources[0].licence.matchedId = "SEE_TERMS_OF_USE";
  expectProblem("refused licence id", refused, /refused licence id/);

  const absent = clone();
  absent.sources[0].licence.value = null;
  expectProblem("absent licence field", absent, /licence field value is missing/);

  const wrongField = clone();
  const target = socrata ? socrata.id : row.id;
  const targetRow = wrongField.sources.find((source) => source.id === target);
  targetRow.licence.field = targetRow.engine === "Socrata" ? "license" : "license_title";
  expectProblem("wrong licence field", wrongField, /licence field must be/);

  const unparsed = clone();
  unparsed.sources[0].analysis.parses = false;
  expectProblem("unparsed source admitted", unparsed, /did not parse/);

  const noColumns = clone();
  noColumns.sources[0].analysis.columns = [];
  expectProblem("no columns recorded", noColumns, /at least one column/);

  const badChallenge = clone();
  badChallenge.sources[0].endpointAnswers.minted.status = 200;
  expectProblem("minted endpoint answered 200", badChallenge, /did not answer a readable 402/);

  const wrongAmount = clone();
  wrongAmount.sources[0].endpointAnswers.minted.amountAtomic = "1";
  expectProblem("challenge amount disagrees", wrongAmount, /amount disagrees with mint inspect price/);

  const missingShape = clone();
  for (const source of missingShape.sources) {
    if (source.shape === "api") source.shape = "csv";
  }
  for (const source of missingShape.sources) {
    if (source.analysis.shape === "api") source.analysis.shape = "csv";
  }
  missingShape.summary = { ...missingShape.summary };
  expectProblem("shape coverage dropped", missingShape, /covers no source of shape api/);

  // #1603: the eight OGL entries are eight instruments. Each mutation must produce the named failure.
  const expectAllowlistProblem = (name, mutated, pattern) => {
    const found = oglInstrumentProblems(mutated);
    if (!found.some((problem) => pattern.test(problem))) {
      problems.push(`allowlist mutation ${name} stopped biting (expected ${pattern}, got ${JSON.stringify(found.slice(0, 3))})`);
    }
  };
  for (const field of ["licence_version", "governing_law", "courts"]) {
    const missingField = structuredClone(doc);
    delete missingField.admitted.find((entry) => entry.id === "ca-ogl-lgo")[field];
    expectAllowlistProblem(`missing ${field}`, missingField, new RegExp(`ca-ogl-lgo[^]*${field}`));
  }
  const sharedLabel = structuredClone(doc);
  for (const id of OGL_ADMITTED) {
    const entry = sharedLabel.admitted.find((row) => row.id === id);
    entry.label = "OGL v3.0";
    entry.standard_attribution = "Contains public sector information licensed under the Open Government Licence v3.0.";
  }
  expectAllowlistProblem("all eight OGLs share one OGL v3.0 label", sharedLabel, /share one|v3\.0/);
  const frenchOnly = structuredClone(doc);
  const nwt = frenchOnly.admitted.find((entry) => entry.id === "nwt-tno");
  nwt.licence_url = "https://www.gov.nt.ca/en/open-government-licence-northwest-territories";
  nwt.licence_language = "fr";
  expectAllowlistProblem("nwt English statement while only French text", frenchOnly, /English statement[^]*French|French[^]*English/);

  return problems;
}

async function main() {
  const argv = process.argv.slice(2);
  if (argv.includes("--help") || argv.includes("-h")) {
    console.log("usage: node scripts/check-mint402-corpus.mjs\nExit 0 valid · 1 problems · 2 unreadable input.");
    return 0;
  }
  const result = checkMint402Corpus();
  if (result.code === 2) {
    for (const error of result.unreadable) console.error(`check-mint402-corpus: cannot read ${error}`);
    return 2;
  }
  const problems = [...result.problems];
  if (result.code !== 2) problems.push(...mutationProblems(result.artefact, result.allowlist));
  if (problems.length > 0) {
    console.error(`check-mint402-corpus: ${problems.length} problem(s)`);
    for (const problem of problems.slice(0, 30)) console.error(`  - ${problem}`);
    return 1;
  }
  const summary = result.artefact.summary;
  console.log(
    `check-mint402-corpus: ${summary.sources} sources · ${summary.portalsCovered} portals · ` +
      `shapes ${SHAPES.map((shape) => `${shape}=${summary.shapes[shape]}`).join(" ")} · ` +
      `parses ${summary.parses}/${summary.sources} · pii none=${summary.pii.none_detected} possible=${summary.pii.possible_pii} detected=${summary.pii.pii_detected} · ` +
      `all admitted from the licence field`,
  );
  return 0;
}

if (process.argv[1] !== undefined && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  main()
    .then((code) => { process.exitCode = code; })
    .catch((error) => {
      console.error(`check-mint402-corpus: ${error.message}`);
      process.exitCode = 1;
    });
}
