import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import {
  CLASS_IDS,
  chequeDatasetKeys,
  classifyDataset,
  findMisnamedPages,
} from "./lib/dataset-names.mjs";

const root = new URL("../", import.meta.url);
const readJson = (path) => JSON.parse(readFileSync(new URL(path, root), "utf8"));
const readText = (path) => readFileSync(new URL(path, root), "utf8");

const names = readJson("apps/console/src/lib/product-names.json");
const scan = readJson("docs/state/municipal-socrata-scan.json");
const manifest = readJson("docs/state/socrata-snapshots.json");
const ownHits = scan.portals.flatMap((portal) => portal.hits.filter((hit) => hit.classification === "own"));
const hit = (resourceId) => ownHits.find((entry) => entry.resourceId === resourceId);

test("#724: the three names each carry a one-line definition, and the product is unclaimed property", () => {
  assert.equal(names.productName, "unclaimed property");
  assert.deepEqual(
    names.classes.map((entry) => entry.id),
    CLASS_IDS,
  );
  for (const entry of names.classes) {
    assert.ok(entry.name.length > 0, `${entry.id} has no name`);
    assert.ok(entry.definition.length > 20, `${entry.id} has no definition`);
    assert.ok(!/\n/.test(entry.definition), `${entry.id}'s definition is not one line`);
  }
  assert.deepEqual(new Set(names.classes.map((entry) => entry.name)), new Set(["escheated property", "uncashed cheques", "name lookup"]));
});

test("#724: the classification reuses #723's recorded facts, and all three classes are on the record", () => {
  const byId = new Map(ownHits.map((entry) => [entry.resourceId, classifyDataset(entry)]));
  assert.equal(byId.get("4hhd-fzq6"), "escheated-property", "Providence is the escheated-property class");
  assert.equal(byId.get("ea8s-irrm"), "uncashed-cheques", "Ramsey's amount+payee list is uncashed cheques");
  const austin = ownHits.find((entry) => entry.name === "Unclaimed Property" && entry.amountColumns?.length === 0);
  assert.ok(austin, "the name-only Unclaimed Property hit is on the record");
  assert.equal(classifyDataset(austin), "name-lookup", "a name-only list is a lookup, not property");
  for (const id of CLASS_IDS) assert.ok(ownHits.some((entry) => classifyDataset(entry) === id), `no artefact hit classifies as ${id}`);
});

test("#724: a chequebook is not an amount list, and a name-only list is not property", () => {
  assert.equal(classifyDataset({ name: "Unclaimed Checks", tabular: true, amountColumns: ["amount"], ownerColumns: ["name"] }), "uncashed-cheques");
  assert.equal(classifyDataset({ name: "Unclaimed Money", tabular: true, amountColumns: ["check_amount"], ownerColumns: ["payee_name"] }), "uncashed-cheques");
  assert.equal(classifyDataset({ name: "Unclaimed Property", tabular: true, amountColumns: [], ownerColumns: ["last"] }), "name-lookup");
  assert.equal(classifyDataset({ name: "Unclaimed Payments", tabular: true, amountColumns: ["amount"], ownerColumns: [] }), "name-lookup");
  assert.equal(classifyDataset({ name: "Unclaimed Property", tabular: true, amountColumns: ["amount"], ownerColumns: ["owner"] }), "escheated-property");
  assert.equal(classifyDataset({ name: "Abandoned Checks", tabular: false, amountColumns: [], ownerColumns: [] }), "uncashed-cheques");
});

test("#724: the manifest calls Ramsey's cheque list what it is and records its class", () => {
  const ramsey = manifest.datasets.find((dataset) => dataset.resourceId === "ea8s-irrm");
  assert.ok(ramsey, "the Ramsey dataset is in the manifest");
  assert.equal(ramsey.name, "Uncashed cheques");
  assert.equal(ramsey.datasetClass, "uncashed-cheques");
  assert.ok(!/unclaimed[\s-]?(?:property|money)/i.test(ramsey.name));
});

test("#724: the guard trips on a deliberate mismatch and allows a correct separation", () => {
  const mismatch = findMisnamedPages({
    pages: [{ path: "deliberate.md", text: "The county's Unclaimed Money list is part of our unclaimed property product." }],
    chequeKeys: ["unclaimed money"],
  });
  assert.equal(mismatch.length, 1);
  assert.match(mismatch[0], /deliberate\.md/);

  const correct = findMisnamedPages({
    pages: [{ path: "correct.md", text: "Uncashed cheques are a separate product from unclaimed property." }],
    chequeKeys: ["uncashed cheques"],
  });
  assert.deepEqual(correct, []);
});

test("#724: no committed public page sells the cheque list as unclaimed property", () => {
  const pages = [
    "apps/console/src/app/history/page.tsx",
    "apps/console/src/app/unclaimed/page.tsx",
    "apps/console/src/app/price-index/page.tsx",
    "apps/console/src/app/llms.txt/route.ts",
    "apps/console/src/app/page.tsx",
    "docs/plan/socrata-snapshots.md",
  ].map((path) => ({ path, text: readText(path) }));
  const chequeHits = ownHits.filter((entry) => classifyDataset(entry) === "uncashed-cheques");
  const keys = [...new Set(chequeHits.flatMap(chequeDatasetKeys)), "uncashed cheques"];
  assert.deepEqual(findMisnamedPages({ pages, chequeKeys: keys }), []);
});
