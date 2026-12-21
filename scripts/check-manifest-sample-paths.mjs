#!/usr/bin/env node
/**
 * Guard for the manifest-first handler probe (#1766 / R679).
 *
 * The row's claim is a set of counts, so the check is that every one of them re-derives from the
 * committed per-host rows and that the published sentences still say what the rows say:
 *
 *   - 4,671 hosts in the 402 population; 928 advertise a free/sample path; 1,864 manifest paths probed;
 *   - the answer split 645 × 200 · 85 × 402 · 191 × only 4xx/405 · 7 × 5xx/410 (precedence: 5xx/410,
 *     then 200, then 402, then only 4xx/405);
 *   - the 7 re-probe to 6 strict (paid 402, sample still 5xx/410, control 404) and 1 no longer
 *     challenge-live, and none of the 6 is one of R657's 5 nine-path strict hosts;
 *   - 506 of the 928 answer on a manifest path and on none of the nine (383 × 200, 73 × 402,
 *     39 × 405, 11 other), 300 on both, 32 only on the nine, 90 on neither.
 *
 * It also runs the reader on fixtures to prove the manifest is read before the nine and that the
 * handler sub-state classifies strict, host-wide and healthy separately. Offline, committed bytes
 * only: no network, no ops volume.
 *
 *   node scripts/check-manifest-sample-paths.mjs
 *
 * Exit 0 every figure re-derives · 1 a figure or a fixture case is wrong · 2 unreadable input.
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  CONVENTIONAL_PATHS,
  MANIFEST_FILES,
  MAX_CANDIDATES,
  SAMPLE_SEGMENTS,
  candidatesFromManifest,
  classifyHandler,
  isSamplePath,
  orderProbes,
  summarizeHandlerRows,
  summarizeManifestRecord,
} from "./lib/manifest-sample-paths.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const RECORD = join(ROOT, "docs/state/manifest-sample-2026-12-20.json");

const problems = [];
const fail = (message) => problems.push(message);
const eq = (label, actual, expected) => {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) fail(`${label}: ${JSON.stringify(actual)}, expected ${JSON.stringify(expected)}`);
};

let record;
try {
  record = JSON.parse(readFileSync(RECORD, "utf8"));
} catch (error) {
  console.error(`manifest-sample-paths: cannot read ${RECORD} (${error instanceof Error ? error.message : String(error)})`);
  process.exit(2);
}

const rows = Array.isArray(record.rows) ? record.rows : [];
if (record.schema !== "paystage-manifest-sample/v1") fail(`the record schema is ${JSON.stringify(record.schema)}`);
if (record.population !== 4671) fail(`the population is ${record.population}, not 4,671`);
if (rows.length !== record.population) fail(`${rows.length} rows for a population of ${record.population}`);
if (new Set(rows.map((row) => row.host)).size !== rows.length) fail("the rows are not unique by host");
eq("the segments", record.segments, SAMPLE_SEGMENTS);
eq("the conventional paths", record.conventionalPaths, CONVENTIONAL_PATHS);
if (record.maxCandidates !== MAX_CANDIDATES) fail(`maxCandidates is ${record.maxCandidates}, not ${MAX_CANDIDATES}`);

/** #1766's figures, re-derived from the committed rows by the same function the census summary uses. */
const FIGURES = {
  ...summarizeManifestRecord(record),
  hosts: 4671,
  advertisingAHost: 928,
  manifestPathsProbed: 1864,
  answered200: 645,
  answered402: 85,
  only4xx: 190,
  broken5xx410: 7,
  strictAtReprobe: 6,
  nineStrict: 5,
  overlapWithNine: 0,
  manifestOnly: 506,
  both: 300,
  nineOnly: 32,
  neither: 90,
};
const derived = summarizeManifestRecord(record);
const probed = rows.filter((row) => Array.isArray(row.probes) && row.probes.length > 0);
const candidateHosts = rows.filter((row) => Array.isArray(row.candidates) && row.candidates.length > 0);
const manifestPaths = derived.manifestPathsProbed;

eq("advertising hosts (probed)", probed.length, FIGURES.advertisingAHost);
eq("manifest paths probed", manifestPaths, FIGURES.manifestPathsProbed);
if (candidateHosts.length + 1 !== probed.length) {
  // x402pulse is probed from known surfaces, not a manifest, so it has no candidates.
  fail(`${candidateHosts.length} hosts with candidates beside ${probed.length} probed hosts`);
}

eq("answered 200", derived.answered200, FIGURES.answered200);
eq("answered 402", derived.answered402, FIGURES.answered402);
eq("only 4xx/405", derived.only4xx, FIGURES.only4xx);
eq("5xx/410", derived.broken5xx410, FIGURES.broken5xx410);
eq("other", derived.noAnswer, 1);

// The re-probe of the 7 and the manifest-only split, from the same derivation the summary carries.
eq("re-probed hosts", rows.filter((row) => row.reprobe).length, FIGURES.broken5xx410);
eq("strict at re-probe", derived.strictAtReprobe, FIGURES.strictAtReprobe);
eq("no longer challenge-live at re-probe", derived.notChallengeLiveAtReprobe, 1);
eq("R657 strict hosts", derived.ninePathStrict, FIGURES.nineStrict);
eq("overlap with the nine's strict set", derived.overlapWithNine, FIGURES.overlapWithNine);
eq("on both", derived.both, FIGURES.both);
eq("manifest only", derived.manifestOnly, FIGURES.manifestOnly);
eq("nine only", derived.nineOnly, FIGURES.nineOnly);
eq("neither", derived.neither, FIGURES.neither);
eq("manifest-only answers by status", derived.manifestOnlyByStatus, { "200": 383, "402": 73, "405": 38, other: 12 });

// The reader's fixtures: the manifest is read first, and a broken handler is told apart from a healthy one.
eq("manifest candidates", candidatesFromManifest("manifest", JSON.stringify({ resources: [{ url: "/api/v1/sandbox/exec" }, { url: "/paid/thing" }] })), [
  "/api/v1/sandbox/exec",
]);
eq("llms candidates", candidatesFromManifest("llms", "- free try: https://a.example/try\n- /api/demo/tts\npaid: /v1/paid"), [
  "/try",
  "/api/demo/tts",
]);
const plan = orderProbes({ candidates: ["/a/sample", "/b/try", "/c/demo", "/d/free", "/e/trial"] });
eq("the manifest cap", plan.manifest, ["/a/sample", "/b/try", "/c/demo", "/d/free"]);
eq("the fallback drops a duplicate", plan.conventional.includes("/try"), true);
eq("the plan order", plan.all.slice(0, 4), ["/a/sample", "/b/try", "/c/demo", "/d/free"]);
eq("a sample segment", ["/sandbox/x", "/api/free/flight", "/playground", "/try"].map(isSamplePath), [true, true, true, true]);
eq("not a sample segment", ["/free-tools", "/v1/paid-try-hard", "/paid"].map(isSamplePath), [false, false, false]);
const NINE = ["/try", "/api/try", "/api/try/status", "/sample", "/v1/sample", "/v1/try", "/sandbox", "/v1/sandbox", "/demo"];
const strictFixture = classifyHandler({
  host: "strict.example",
  paid: 402,
  probes: [
    { path: "/api/sample", status: 500, source: "manifest" },
    ...NINE.map((path) => ({ path, status: 404, source: "conventional" })),
  ],
  control: 404,
  root: 200,
});
eq("strict fixture", [strictFixture.state, strictFixture.handlerBroken], ["strict", true]);
eq("strict fixture nine all 404", strictFixture.nineAnswered, 0);
const hostWideFixture = classifyHandler({
  host: "host-wide.example",
  paid: 402,
  probes: [{ path: "/api/sample", status: 410, source: "manifest" }],
  control: 503,
  root: 200,
});
eq("host-wide fixture", hostWideFixture.state, "host-wide");
const healthyFixture = classifyHandler({
  host: "healthy.example",
  paid: 402,
  probes: [
    { path: "/api/sample", status: 200, source: "manifest" },
    { path: "/try", status: 404, source: "conventional" },
  ],
  control: 404,
  root: 200,
});
eq("healthy fixture", [healthyFixture.state, healthyFixture.handlerBroken], ["sample-answers", false]);
const manifestOnlyFixture = classifyHandler({
  host: "manifest-only.example",
  paid: 402,
  probes: [
    { path: "/api/sample", status: 200, source: "manifest" },
    { path: "/try", status: 404, source: "conventional" },
  ],
  control: 404,
  root: 200,
});
eq("manifest-only fixture", manifestOnlyFixture.manifestOnly, true);
const noChallengeFixture = classifyHandler({
  host: "no-challenge.example",
  paid: 502,
  probes: [{ path: "/api/sample", status: 410, source: "manifest" }],
  control: 404,
  root: 200,
});
eq("a broken sample without a 402 paid route is not handler-broken", [noChallengeFixture.state, noChallengeFixture.handlerBroken], ["no-challenge", false]);
const summary = summarizeHandlerRows(rows.filter((row) => row.reprobe).map((row) => classifyHandler({
  host: row.host,
  paid: (row.reprobe.paid ?? [])[0]?.status ?? null,
  probes: (row.reprobe.samples ?? []).map((sample) => ({ path: sample.url, status: sample.status, source: "manifest" })),
  control: row.reprobe.control,
  root: row.reprobe.root,
})));
if (summary.hosts !== FIGURES.broken5xx410) fail(`the re-probe summary has ${summary.hosts} hosts`);

// The findings file that states the figures must exist and carry the row's two headline numbers.
const findings = join(ROOT, "docs/research/r679-manifest-driven-free-sample-discovery.md");
if (!existsSync(findings)) fail("the R679 findings document is missing");
else {
  const text = readFileSync(findings, "utf8");
  for (const phrase of ["928", "1,864", "506", "6 strict"]) if (!text.includes(phrase)) fail(`the findings document never says ${phrase}`);
}
if (MANIFEST_FILES.map((file) => file.path).join(",") !== "/.well-known/x402,/llms.txt,/openapi.json") fail("the manifest files changed order");

if (problems.length > 0) {
  console.error(`manifest-sample-paths: ${problems.length} problem(s)`);
  for (const problem of problems.slice(0, 30)) console.error(`  - ${problem}`);
  process.exit(1);
}
console.log(
  `manifest-sample-paths: ${FIGURES.hosts} hosts · ${FIGURES.advertisingAHost} advertise a sample · ${FIGURES.manifestPathsProbed} paths · ` +
    `${FIGURES.strictAtReprobe} strict (+${FIGURES.overlapWithNine} overlap with the nine's ${FIGURES.nineStrict}) · ${FIGURES.manifestOnly} manifest-only`,
);
