#!/usr/bin/env node
/**
 * #687's guard: the committed Socrata snapshot series must stay evidence.
 *
 * Offline only. It does not fetch. It re-hashes every committed snapshot, checks the manifest's
 * counts against the files, refuses a baseline that carries a diff (the "do not seed a second
 * capture" rule), recomputes a computed diff from its two snapshots, and compares the page
 * projection to the manifest. It also fails when the published page stops reading the projection,
 * so the history window and the "not a claim about the source's accuracy" line cannot drift into
 * hand-written prose.
 *
 * Exit 0 valid · 1 invalid · 2 the manifest or projection is missing/unreadable.
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import {
  MANIFEST_PATH,
  PROJECTION_PATH,
  historyWindow,
  projectManifest,
  validateManifest,
} from "../scripts/lib/socrata-snapshots.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const MANIFEST = join(ROOT, MANIFEST_PATH);
const PROJECTION = join(ROOT, PROJECTION_PATH);
const PAGE = join(ROOT, "apps/console/src/app/history/page.tsx");
const failures = [];

function readJson(path, label) {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    console.error(`check-socrata-snapshots: cannot read ${label} at ${path}: ${String(error).slice(0, 200)}`);
    process.exit(2);
  }
}

const manifest = readJson(MANIFEST, MANIFEST_PATH);
const projection = readJson(PROJECTION, PROJECTION_PATH);
const files = new Map();

for (const dataset of manifest.datasets ?? []) {
  for (const snapshot of dataset.snapshots ?? []) {
    if (snapshot.file && existsSync(join(ROOT, snapshot.file))) files.set(snapshot.snapshotId, readJson(join(ROOT, snapshot.file), snapshot.file));
    if (snapshot.diff?.file && existsSync(join(ROOT, snapshot.diff.file))) files.set(`diff:${snapshot.snapshotId}`, readJson(join(ROOT, snapshot.diff.file), snapshot.diff.file));
  }
}

failures.push(...validateManifest(manifest, { files, projection }));

/* The page must render from the generated projection, and its window/disclaimer must be projection copy. */
if (!existsSync(PAGE)) {
  failures.push("apps/console/src/app/history/page.tsx is missing");
} else {
  const source = readFileSync(PAGE, "utf8");
  if (!source.includes("socrata-history.generated.json")) failures.push("the page does not read the generated projection");
  if (!source.includes("copy.disclaimer")) failures.push("the page does not render the disclaimer from the projection");
  if (/\b20\d\d-\d\d-\d\d\b/.test(source)) failures.push("the page hard-codes a date instead of rendering the history window");
}

/* A baseline is a legitimate state, not a broken one — but it must say so where a reader looks. */
const captures = (manifest.datasets ?? []).reduce((sum, dataset) => sum + (dataset.snapshots?.length ?? 0), 0);
const window = historyWindow(manifest);
if (captures === (manifest.datasets ?? []).length) {
  if (projection.copy?.baseline && !/second capture/.test(projection.copy.baseline)) {
    failures.push("a baseline-only series must tell the reader the diff needs a second capture");
  }
  if (window.status !== "single_capture") failures.push("one capture per dataset must report a single_capture window");
}

/* Exercise the rule on a copy: a baseline with a diff must be red, so a rule that stopped biting is visible. */
const mutated = structuredClone(manifest);
const first = mutated.datasets?.[0]?.snapshots?.[0];
if (!first) failures.push("the manifest holds no snapshot to mutate in the negative test");
else {
  first.diff = { ...first.diff, added: 1 };
  if (!validateManifest(mutated, { files, projection: projectManifest(mutated) }).some((problem) => /baseline must have an empty diff/.test(problem))) {
    failures.push("the baseline-empty-diff rule stopped biting");
  }
}

/* #1265: a dataset carrying SEE_TERMS_OF_USE must be refused as "licence not stated", not admitted. */
const licenceMutated = structuredClone(manifest);
const licenceTarget = licenceMutated.datasets?.[0];
if (!licenceTarget) failures.push("the manifest holds no dataset to mutate in the licence negative test");
else {
  licenceTarget.licence = { ...(licenceTarget.licence ?? {}), licenseId: "SEE_TERMS_OF_USE", admitted: true, report: null, reason: null };
  if (
    !validateManifest(licenceMutated, { files, projection: projectManifest(licenceMutated) }).some((problem) =>
      /licence not stated/.test(problem) && /SEE_TERMS_OF_USE/.test(problem),
    )
  ) {
    failures.push("the licence allowlist admission rule stopped biting");
  }
}

if (failures.length) {
  console.error(`check-socrata-snapshots: ${failures.length} failure(s)`);
  for (const failure of failures.slice(0, 25)) console.error(`  - ${failure}`);
  process.exit(1);
}

const secondState = manifest.datasets.some((dataset) => dataset.snapshots.length > 1)
  ? "diff computed"
  : "diff baseline (a second capture has not happened yet)";
console.log(
  `check-socrata-snapshots: ${manifest.datasets.length} datasets, ${captures} snapshot(s), window ${window.label}, ${secondState}, valid`,
);
