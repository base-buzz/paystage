/**
 * #732's guard tests — offline, fixtures only, no network.
 *
 * The manifest's whole point is that a legal threshold is never published without its provenance. So the negative cases
 * are the product: strip the citation, the URL, the read date, the amount from the quote, the evidence of sending or the
 * compliance boundary, and each must turn the guard red. A guard that only passes the good record tests nothing.
 *
 * Run with `node --test scripts/notice-manifest.test.mjs` (wired into `ci-local`).
 */
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { test } from "node:test";

import {
  amountText,
  checkDoc,
  checkManifest,
  shapeProblems,
  thresholdProblems,
} from "./check-notice-manifest.mjs";

const root = new URL("../", import.meta.url);
const readJson = (path) => JSON.parse(readFileSync(new URL(path, root), "utf8"));
const readText = (path) => readFileSync(new URL(path, root), "utf8");

const manifest = readJson("apps/console/src/lib/notice-manifest.json");
const docPath = new URL("docs/plan/notice-manifest.md", root);
const doc = existsSync(docPath) ? readFileSync(docPath, "utf8") : null;
const clone = () => structuredClone(manifest);

test("#732: the committed manifest names due-diligence notice fulfilment first", () => {
  assert.equal(manifest.firstProduct.name, "due-diligence notice fulfilment");
  assert.equal(manifest.firstProduct.rank, 1);
  assert.equal(manifest.firstProduct.dataPresent, false);
  assert.match(manifest.firstProduct.implementationStatus, /shape only/i);
  assert.deepEqual(checkManifest(manifest), []);
});

test("#732: both statutory thresholds carry state, citation, URL, read date and the quoted number", () => {
  assert.equal(manifest.thresholds.length, 2);
  for (const threshold of manifest.thresholds) {
    assert.deepEqual(thresholdProblems(threshold), [], `${threshold.id} is not publishable`);
    assert.equal(threshold.state, "Florida");
    assert.match(threshold.citation, /§ 717\.117\(\d\)/);
    assert.match(threshold.url, /^https:\/\/www\.leg\.state\.fl\.us\//);
    assert.match(threshold.dateRead, /^\d{4}-\d{2}-\d{2}$/);
    assert.ok(threshold.quote.includes(amountText(threshold.amount.usd)));
    assert.ok(threshold.quote.includes(`${threshold.window.minDaysBeforeFiling} days`));
    if (threshold.window.maxDaysBeforeFiling) {
      assert.ok(threshold.quote.includes(`${threshold.window.maxDaysBeforeFiling} days`));
    }
  }
  const first = manifest.thresholds[0];
  assert.equal(first.amount.usd, 50);
  assert.equal(first.window.minDaysBeforeFiling, 90);
  assert.equal(first.window.maxDaysBeforeFiling, 180);
});

test("#732: a threshold without a citation is red", () => {
  for (const field of ["citation", "state", "url", "dateRead"]) {
    const broken = clone();
    broken.thresholds[0][field] = "";
    assert.ok(
      checkManifest(broken).some((problem) => problem.includes(`no ${field}`)),
      `a threshold with no ${field} was accepted`,
    );
  }
});

test("#732: a quote that no longer contains the threshold is red", () => {
  const broken = clone();
  broken.thresholds[0].quote = "Property may be reported at any time.";
  assert.ok(checkManifest(broken).some((problem) => /quote does not contain \$50/.test(problem)));
});

test("#732: the output shape requires evidence of sending, and a record without it is red", () => {
  const names = manifest.output.requiredFields.map((field) => field.name);
  for (const required of ["noticeId", "ownerRef", "channel", "recipientAddress", "noticeDate", "windowOpensOn", "windowClosesOn", "content", "evidenceOfSending", "status"]) {
    assert.ok(names.includes(required), `output is missing ${required}`);
  }
  const evidence = manifest.output.evidenceOfSending.requiredFields.map((field) => field.name);
  assert.deepEqual(evidence, ["kind", "capturedAt", "reference"]);
  assert.deepEqual(shapeProblems(manifest.output.requiredFields, "output"), []);

  const broken = clone();
  broken.output.requiredFields = broken.output.requiredFields.filter((field) => field.name !== "evidenceOfSending");
  assert.ok(checkManifest(broken).some((problem) => /no evidenceOfSending/.test(problem)));
});

test("#732: the input shape names every field a dormant list must carry", () => {
  const names = manifest.input.requiredFields.map((field) => field.name);
  for (const required of ["holderName", "holderState", "reportDueDate", "ownerName", "ownerLastKnownAddress", "propertyType", "propertyValueUsd", "datePropertyBecamePayable"]) {
    assert.ok(names.includes(required), `input is missing ${required}`);
  }
  assert.deepEqual(shapeProblems(manifest.input.requiredFields, "input"), []);
});

test("#732: weakening the compliance boundary is red", () => {
  const broken = clone();
  broken.complianceBoundary.statement = "We decide whether the holder complied and offer legal advice.";
  assert.ok(checkManifest(broken).some((problem) => /compliance boundary does not say/.test(problem)));
});

test("#732: the manifest may not claim data it does not hold", () => {
  const broken = clone();
  broken.firstProduct.dataPresent = true;
  assert.ok(checkManifest(broken).some((problem) => /claims data/.test(problem)));
});

test("#732: the published doc carries the same citations and the boundary sentence", { skip: doc === null }, () => {
  assert.deepEqual(checkDoc(doc, manifest), []);
  const missing = doc.replace("https://www.leg.state.fl.us/statutes/index.cfm?App_mode=Display_Statute&URL=0700-0799/0717/Sections/0717.117.html", "");
  assert.ok(checkDoc(missing, manifest).some((problem) => /does not carry https:/.test(problem)));
});
