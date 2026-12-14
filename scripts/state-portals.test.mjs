import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { DATA_PATH, ROOT, validateClassification } from "./check-state-portals.mjs";

const good = JSON.parse(readFileSync(join(ROOT, DATA_PATH), "utf8"));
const clone = () => JSON.parse(JSON.stringify(good));

test("the committed classification table passes", () => {
  assert.deepEqual(validateClassification(good), []);
});

test("a fourth class (or the old blocked label) fails", () => {
  const data = clone();
  data.classes = ["bulk-file", "js-app", "blocked"];
  assert.match(validateClassification(data).join("\n"), /classes must be exactly/);

  const blocked = clone();
  blocked.portals.find((p) => p.state === "FL").class = "blocked";
  assert.match(validateClassification(blocked).join("\n"), /FL: class "blocked" is not one of/);
});

test("every entry needs a reason, a probe date and the user agent used", () => {
  for (const [field, pattern] of [
    ["reason", /FL: reason is missing/],
    ["probeDate", /FL: probeDate is missing/],
    ["userAgent", /FL: userAgent is missing/],
  ]) {
    const data = clone();
    delete data.portals.find((p) => p.state === "FL")[field];
    assert.match(validateClassification(data).join("\n"), pattern);
  }
});

test("unreachable reasons cannot be flattened into one", () => {
  const data = clone();
  const fl = data.portals.find((p) => p.state === "FL");
  const ny = data.portals.find((p) => p.state === "NY");
  ny.reason = fl.reason;
  assert.match(validateClassification(data).join("\n"), /NY: reason duplicates FL/);

  const flattened = clone();
  flattened.portals.find((p) => p.state === "FL").reason = "could not read it";
  assert.match(validateClassification(flattened).join("\n"), /FL: reason does not support class unreachable/);
});

test("a js-app per-name cost must name the browser prerequisite and carry no number", () => {
  const numeric = clone();
  numeric.portals.find((p) => p.state === "TX").perNameCost.value = 12.5;
  assert.match(validateClassification(numeric).join("\n"), /TX: js-app perNameCost carries a number|TX: js-app perNameCost\.value must be null/);

  const sibling = clone();
  sibling.portals.find((p) => p.state === "CA").secondsPerName = 10;
  assert.match(validateClassification(sibling).join("\n"), /CA: js-app entry carries a numeric per-name cost field secondsPerName/);

  const noBrowser = clone();
  noBrowser.portals.find((p) => p.state === "TX").perNameCost.prerequisite = "a fast path";
  assert.match(validateClassification(noBrowser).join("\n"), /TX: js-app perNameCost\.prerequisite must state the browser/);

  const missing = clone();
  delete missing.portals.find((p) => p.state === "CA").perNameCost;
  assert.match(validateClassification(missing).join("\n"), /CA: js-app must carry a perNameCost object/);
});

test("the corrected state-to-class table cannot silently change", () => {
  const data = clone();
  data.portals.find((p) => p.state === "OK").class = "js-app";
  assert.match(validateClassification(data).join("\n"), /OK: corrected table says bulk-file/);

  const swan = clone();
  swan.portals.find((p) => p.state === "CA").class = "unreachable";
  assert.match(validateClassification(swan).join("\n"), /CA: corrected table says js-app/);
});

test("portals stay grouped in access order", () => {
  const data = clone();
  const unreachable = data.portals.find((p) => p.state === "OH");
  data.portals = [unreachable, ...data.portals.filter((p) => p.state !== "OH")];
  assert.match(validateClassification(data).join("\n"), /not grouped in access order/);
});
