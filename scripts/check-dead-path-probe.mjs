#!/usr/bin/env node
/**
 * Offline guard for #1185 / R348: the 404-class probe tries both methods and redirects before it
 * records a status, every row carries the shape that produced its final status, a 402 from any
 * shape is payable, a 405 is alive-method-mismatch and never dead, and the published dead count
 * states the shapes tried.
 *
 *   node scripts/check-dead-path-probe.mjs   # exit 0 clean · 1 a claim is unsupported · 2 unreadable
 *
 * Read-only, committed bytes only. CI never probes another party's host.
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  PROBE_CLASSES,
  PROBE_SHAPES,
  SHAPES_TRIED,
  assertDeadPathProbeArtefact,
} from "./lib/dead-path-probe.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const FILES = {
  input: join(ROOT, "docs/state/host-sweep-404-2026-12-06.json"),
  generated: join(ROOT, "apps/console/src/lib/dead-path-probe.generated.json"),
  lib: join(ROOT, "apps/console/src/lib/dead-path-probe.ts"),
  component: join(ROOT, "apps/console/src/components/board-site/DeadPathSection.tsx"),
  page: join(ROOT, "apps/console/src/app/board-site/method/page.tsx"),
};

const problems = [];
const fail = (message) => problems.push(message);
const readText = (path, label) => {
  if (!existsSync(path)) {
    fail(`${label} is missing at ${path}`);
    return "";
  }
  return readFileSync(path, "utf8");
};
const readJson = (path, label) => {
  const text = readText(path, label);
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch (error) {
    console.error(`dead-path-probe: ${label} is not JSON — ${error instanceof Error ? error.message : String(error)}`);
    process.exit(2);
  }
};

const input = readJson(FILES.input, "the recorded 404-class input");
const committed = readJson(FILES.generated, "the committed dead-path probe");
if (!input || !committed) {
  for (const problem of problems) console.error(`dead-path-probe: ${problem}`);
  process.exit(2);
}

if (!Array.isArray(input.rows) || input.rows.length === 0) fail("the 404-class input has no rows");
for (const row of input.rows ?? []) {
  if (row.status !== 404) fail(`${row.host ?? "a row"}: the input is not a 404 row (status ${row.status})`);
}

let derived;
try {
  derived = assertDeadPathProbeArtefact(committed);
} catch (error) {
  fail(`the committed artefact does not re-derive — ${error instanceof Error ? error.message : String(error)}`);
}

if (committed) {
  if (committed.complete !== true) fail("the artefact is not marked complete");
  if (committed.source?.file !== "docs/state/host-sweep-404-2026-12-06.json") fail("the artefact does not name the 404-class input file");
  if (committed.source?.recordedStatus !== 404) fail("the artefact does not name the recorded 404 status");
  if (committed.source?.recordedRows !== (input.rows?.length ?? -1)) {
    fail(`the artefact says ${committed.source?.recordedRows} recorded rows, the input has ${input.rows?.length}`);
  }
  if (committed.sourceTotal !== (input.rows?.length ?? -1)) fail("sourceTotal does not equal the input 404-class size");
  if (committed.fetched !== committed.rows?.length) fail("fetched does not equal the row count");
  if (committed.rows?.length !== (input.rows?.length ?? -1)) {
    fail(`the artefact holds ${committed.rows?.length} rows, the 404 class has ${input.rows?.length}`);
  }
  const inputHosts = new Set((input.rows ?? []).map((row) => row.host));
  const rowHosts = new Set((committed.rows ?? []).map((row) => row.host));
  for (const host of inputHosts) if (!rowHosts.has(host)) fail(`recorded 404 host ${host} is missing from the artefact`);
  for (const host of rowHosts) if (!inputHosts.has(host)) fail(`artefact host ${host} is not in the 404-class input`);

  if (JSON.stringify(committed.shapesTried) !== JSON.stringify(SHAPES_TRIED)) {
    fail(`the artefact says shapes tried ${JSON.stringify(committed.shapesTried)}, expected ${JSON.stringify(SHAPES_TRIED)}`);
  }
  if (JSON.stringify(committed.summary?.shapesTried) !== JSON.stringify(SHAPES_TRIED)) {
    fail("the summary does not state the shapes tried");
  }
  if (JSON.stringify(committed.probeShapes) !== JSON.stringify(PROBE_SHAPES)) fail("the artefact probeShapes does not match the module");
  if (!/GET/.test(String(committed.method)) || !/POST with an empty JSON body/.test(String(committed.method)) || !/redirects/.test(String(committed.method))) {
    fail("the method note does not state GET, POST with an empty JSON body and redirects");
  }
  if (!Number.isFinite(Date.parse(String(committed.at)))) fail("the artefact has no parseable probe instant");
  if (!Number.isFinite(Date.parse(String(committed.probeWindow?.startedAt)))) fail("the artefact has no parseable probe window start");
  if (!Number.isFinite(Date.parse(String(committed.probeWindow?.finishedAt)))) fail("the artefact has no parseable probe window finish");

  for (const row of committed.rows ?? []) {
    const shape = row.finalShape;
    if (!PROBE_SHAPES.includes(shape)) fail(`${row.host}: finalShape ${JSON.stringify(shape)} is not one of the probe shapes`);
    if (!Array.isArray(row.shapesTried) || !row.shapesTried.includes(shape)) fail(`${row.host}: finalShape is not in shapesTried`);
    if (row.status === 405 && row.statusClass !== PROBE_CLASSES.ALIVE_METHOD_MISMATCH) {
      fail(`${row.host}: HTTP 405 is recorded as ${row.statusClass}, not alive-method-mismatch`);
    }
    if (row.statusClass === PROBE_CLASSES.DEAD && (row.attempts ?? []).some((attempt) => attempt.status === 405)) {
      fail(`${row.host}: a 405 is recorded as dead`);
    }
    if (row.statusClass === PROBE_CLASSES.PAYABLE && !(row.attempts ?? []).some((attempt) => attempt.status === 402)) {
      fail(`${row.host}: payable row has no 402 attempt`);
    }
    if (row.statusClass === PROBE_CLASSES.DEAD) {
      const get = (row.attempts ?? []).some((attempt) => (attempt.shape === "GET" || attempt.shape === "GET+redirects") && attempt.status === 404);
      const post = (row.attempts ?? []).some(
        (attempt) => (attempt.shape === "POST {}" || attempt.shape === "POST {}+redirects") && attempt.status === 404,
      );
      if (!get || !post) fail(`${row.host}: dead without a 404 on both GET and POST`);
    }
  }
}

/** The page, component and module must read the artefact through the typed module and publish it. */
const lib = readText(FILES.lib, "the typed dead-path module");
const component = readText(FILES.component, "the dead-path section component");
const page = readText(FILES.page, "the 402board method page");
if (lib && !/dead-path-probe\.generated\.json/.test(lib)) fail("the typed module does not import the committed artefact");
if (lib && !/POST with an empty JSON body/.test(lib)) fail("the typed module does not state the POST-with-empty-JSON shape");
if (lib && !/redirects followed/.test(lib)) fail("the typed module does not state that redirects were followed");
if (lib && !/alive-method-mismatch/.test(lib)) fail("the typed module does not name alive-method-mismatch");
if (component && !/data-dead-path-section/.test(component)) fail("the section has no marker a test can find");
if (component && !/data-dead-count/.test(component)) fail("the section has no dead-count marker");
if (component && !/deadPathCountSentence/.test(component)) fail("the section does not render the dead-count sentence");
if (page && !/DeadPathSection/.test(page)) fail("the method page does not render DeadPathSection");

if (problems.length > 0) {
  for (const problem of problems.slice(0, 25)) console.error(`dead-path-probe: ${problem}`);
  console.error(`dead-path-probe: ${problems.length} problem(s) — the 404-class probe or its published dead count is unsupported`);
  process.exit(1);
}
console.log(
  `dead-path-probe: ok — ${derived.recorded} recorded 404s probed with ${derived.shapesTried.join(", ")}: ` +
    `${derived.dead} dead · ${derived.payable} payable (${derived.payableWithBodyPayee} body payee, ${derived.payableWithHeaderPayee} header payee) · ` +
    `${derived.aliveMethodMismatch} alive-method-mismatch · ${derived.other} other`,
);
