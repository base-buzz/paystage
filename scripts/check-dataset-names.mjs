#!/usr/bin/env node
/**
 * #724's guard: a page may not use "unclaimed property" for a dataset the #723 artefact
 * classifies as uncashed cheques.
 *
 * Three published lists measure three different things (R84): a state's escheated-property
 * file, a municipality's uncashed-cheques list, and a name-only index. The names live in
 * `apps/console/src/lib/product-names.json`; the dataset classification is *reused* from
 * the committed #723 municipal scan fixture (`scripts/fixtures/municipal-socrata-scan.json`), never
 * re-invented by a second scan. The full scan moved to loop.documents under MOAT.md.
 *
 * It is offline. It reads the committed artefact, the committed manifest, and the public
 * page sources; it also runs the rule against a deliberate mismatch so a guard that stopped
 * biting is visible in the run, not in the next review.
 *
 * Exit 0 clean · 1 a naming problem · 2 an input is missing or unreadable.
 */
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import {
  CLASS_IDS,
  chequeDatasetKeys,
  classifyDataset,
  findForbiddenName,
  findMisnamedPages,
  sentences,
} from "./lib/dataset-names.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const NAMES = join(ROOT, "apps/console/src/lib/product-names.json");
const SCAN = join(ROOT, "scripts/fixtures/municipal-socrata-scan.json");
const MANIFEST = join(ROOT, "docs/state/socrata-snapshots.json");
const PAGES = [
  "apps/console/src/app/history/page.tsx",
  "apps/console/src/app/unclaimed/page.tsx",
  "apps/console/src/app/price-index/page.tsx",
  "apps/console/src/app/llms.txt/route.ts",
  "apps/console/src/app/page.tsx",
  "apps/console/src/app/sitemap.xml/route.ts",
];

const failures = [];

function read(path, label) {
  try {
    return readFileSync(join(ROOT, path), "utf8");
  } catch (error) {
    console.error(`check-dataset-names: cannot read ${label} at ${path}: ${String(error).slice(0, 200)}`);
    process.exit(2);
  }
}

function readJson(path, label) {
  try {
    return JSON.parse(read(path, label));
  } catch (error) {
    if (error?.code === "ENOENT") process.exit(2);
    console.error(`check-dataset-names: ${label} is not JSON — ${String(error).slice(0, 200)}`);
    process.exit(2);
  }
}

const names = readJson("apps/console/src/lib/product-names.json", "the product-names file");
const scan = readJson("scripts/fixtures/municipal-socrata-scan.json", "the municipal scan fixture");
const manifest = readJson("docs/state/socrata-snapshots.json", "the Socrata manifest");

/* ---- 1. The naming decision itself: one product, three classes, three definitions. ---- */
if (names.productName !== "unclaimed property") failures.push(`the product is named "${names.productName}", not "unclaimed property"`);
const classById = new Map((names.classes ?? []).map((entry) => [entry.id, entry]));
if (classById.size !== 3) failures.push(`the naming file holds ${classById.size} classes, expected 3`);
for (const id of CLASS_IDS) {
  const entry = classById.get(id);
  if (!entry) failures.push(`the naming file has no class "${id}"`);
  else if (!entry.name || !entry.definition) failures.push(`class "${id}" is missing its name or one-line definition`);
  if (entry) {
    const forbidden = findForbiddenName(entry.name, `${id}.name`);
    if (forbidden) failures.push(forbidden);
  }
}
if (new Set((names.classes ?? []).map((entry) => entry.name)).size !== 3) failures.push("two classes share a name");

/* ---- 2. Reuse #723's facts to classify the datasets it found, and require all three classes on the record. ---- */
const ownHits = (scan.portals ?? []).flatMap((portal) => (portal.hits ?? []).filter((hit) => hit.classification === "own"));
const classified = ownHits.map((hit) => ({ hit, classId: classifyDataset(hit) }));
const classCounts = Object.fromEntries(CLASS_IDS.map((id) => [id, classified.filter((entry) => entry.classId === id).length]));
for (const id of CLASS_IDS) {
  if (!classCounts[id]) failures.push(`the #723 artefact has no own hit classified as "${id}" — the guard has nothing to bite on`);
}

const chequeHits = classified.filter((entry) => entry.classId === "uncashed-cheques").map((entry) => entry.hit);
const chequeKeys = [...new Set(chequeHits.flatMap(chequeDatasetKeys))];
const classNames = new Map(CLASS_IDS.map((id) => [id, classById.get(id)?.name?.toLowerCase()]));

/* ---- 3. The manifest must call each classified dataset by its own name, and record its class. ---- */
for (const dataset of manifest.datasets ?? []) {
  const matched = ownHits.filter((hit) => hit.resourceId && hit.resourceId === dataset.resourceId);
  if (!matched.length) continue;
  const classId = classifyDataset(matched[0]);
  const canonical = classNames.get(classId);
  if (canonical && String(dataset.name).toLowerCase() !== canonical) {
    failures.push(`manifest dataset ${dataset.slug}: name "${dataset.name}" is not the "${canonical}" class the #723 artefact records`);
  }
  if (dataset.datasetClass !== classId) {
    failures.push(`manifest dataset ${dataset.slug}: datasetClass is ${dataset.datasetClass ?? "absent"}, the artefact classifies it as "${classId}"`);
  }
  if (classId === "uncashed-cheques") {
    const forbidden = findForbiddenName(dataset.name, `manifest ${dataset.slug}.name`);
    if (forbidden) failures.push(forbidden);
  }
}

/* ---- 4. The public pages: no page may sell a cheque list as unclaimed property. ---- */
const pageTexts = PAGES.map((path) => ({ path, text: read(path, path) }));
const pageKeys = [...chequeKeys];
if (classNames.get("uncashed-cheques")) pageKeys.push(classNames.get("uncashed-cheques"));
for (const problem of findMisnamedPages({ pages: pageTexts, chequeKeys: pageKeys })) {
  failures.push(problem);
}

/* The page that publishes the names must render them from the one source, not retype them. */
const history = pageTexts.find((page) => page.path.endsWith("history/page.tsx"));
if (!history || !history.text.includes("product-names")) failures.push("apps/console/src/app/history/page.tsx does not read @/lib/product-names");
if (!history || !/PRODUCT_CLASSES/.test(history.text)) failures.push("apps/console/src/app/history/page.tsx does not render PRODUCT_CLASSES");
if (!history || !/PRODUCT_RULE/.test(history.text)) failures.push("apps/console/src/app/history/page.tsx does not render PRODUCT_RULE");

/* ---- 5. The rule is exercised here, so a guard that can no longer fail is visible. ---- */
const deliberateMismatch = findMisnamedPages({
  pages: [{ path: "fixture", text: "The county's Unclaimed Money list is part of our unclaimed property product." }],
  chequeKeys: ["unclaimed money"],
});
if (deliberateMismatch.length !== 1) failures.push("the misuse rule stopped biting: a deliberate mismatch was not caught");
const contrasted = findMisnamedPages({
  pages: [{ path: "fixture", text: "Uncashed cheques are a separate product from unclaimed property." }],
  chequeKeys: ["uncashed cheques"],
});
if (contrasted.length !== 0) failures.push("the misuse rule flags a sentence that correctly separates the two products");

if (failures.length) {
  console.error(`check-dataset-names: ${failures.length} failure(s)`);
  for (const failure of failures.slice(0, 25)) console.error(`  - ${failure}`);
  process.exit(1);
}

const used = sentences(pageTexts.map((page) => page.text).join("\n")).length;
console.log(
  `check-dataset-names: product "${names.productName}", 3 classes, ${ownHits.length} own artefact hits (` +
    `${classCounts["escheated-property"]} escheated, ${classCounts["uncashed-cheques"]} cheques, ${classCounts["name-lookup"]} lookup), ` +
    `${manifest.datasets.length} manifest datasets, ${PAGES.length} pages (${used} sentences) clean`,
);
