import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  funnelArtifactProblems,
  funnelSurfaceProblems,
  sellerCountFromRecord,
  sellerCountProblems,
} from "./lib/census-funnel.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const ARTIFACT = JSON.parse(readFileSync(join(ROOT, "apps/console/src/lib/census-funnel.generated.json"), "utf8"));

const clone = (value) => JSON.parse(JSON.stringify(value));

test("the committed artifact passes its own guard", () => {
  assert.deepEqual(funnelArtifactProblems(ARTIFACT), []);
});

test("a gap that is not the difference between consecutive counts is a problem", () => {
  const mutant = clone(ARTIFACT);
  mutant.steps[1].gapFromPrevious += 1;
  const problems = funnelArtifactProblems(mutant);
  assert.ok(problems.some((problem) => /priced: gapFromPrevious/.test(problem)), problems.join("\n"));
});

test("a step that grows is a problem", () => {
  const mutant = clone(ARTIFACT);
  mutant.steps[1].count = mutant.steps[0].count + 1;
  const problems = funnelArtifactProblems(mutant);
  assert.ok(problems.some((problem) => /larger than hosts/.test(problem)), problems.join("\n"));
});

test("a seller count that is not the last step is a problem", () => {
  const mutant = clone(ARTIFACT);
  mutant.seller.count = mutant.steps[2].count;
  const problems = funnelArtifactProblems(mutant);
  assert.ok(problems.some((problem) => /seller.count/.test(problem)), problems.join("\n"));
});

test("the unchecked sentence must say unchecked and must not say dead", () => {
  const good = clone(ARTIFACT);
  assert.deepEqual(funnelArtifactProblems(good).filter((problem) => /unchecked/.test(problem)), []);
  const dead = clone(ARTIFACT);
  dead.unchecked.sentence = `${dead.unchecked.count} hosts are dead.`;
  assert.ok(funnelArtifactProblems(dead).some((problem) => /unchecked/.test(problem)));
  const silent = clone(ARTIFACT);
  silent.unchecked.sentence = `${silent.unchecked.count} hosts have no lastCheck.`;
  assert.ok(funnelArtifactProblems(silent).some((problem) => /unchecked/.test(problem)));
});

test("a seller count over the census hosts is refused", () => {
  const hosts = ARTIFACT.counts.hosts;
  const sellerCount = ARTIFACT.seller.count;
  assert.deepEqual(sellerCountProblems(sellerCount, { hosts, sellerCount }), []);
  const problems = sellerCountProblems(hosts + 1, { hosts, sellerCount });
  assert.ok(problems.some((problem) => /over the .* census hosts/.test(problem)), problems.join("\n"));
});

test("a seller count that is not the all-three count is refused", () => {
  const hosts = ARTIFACT.counts.hosts;
  const sellerCount = ARTIFACT.seller.count;
  const problems = sellerCountProblems(ARTIFACT.steps[2].count, { hosts, sellerCount });
  assert.ok(problems.some((problem) => /not the price \+ 402 \+ payee count/.test(problem)), problems.join("\n"));
});

test("a seller count is read from a record, and a record without one is null", () => {
  assert.equal(sellerCountFromRecord(ARTIFACT), ARTIFACT.seller.count);
  assert.equal(sellerCountFromRecord({ counts: { allThree: 7 } }), 7);
  assert.equal(sellerCountFromRecord({ something: 1 }), null);
});

test("a surface that calls the 402 answerers sellers is refused", () => {
  const problems = funnelSurfaceProblems("4,790 sellers answered our challenge.", {
    hosts: ARTIFACT.counts.hosts,
    sellerCount: ARTIFACT.seller.count,
  });
  assert.ok(problems.length > 0, "expected a refusal");
});

test("a surface that calls the census hosts sellers is refused", () => {
  const problems = funnelSurfaceProblems(`We measured ${ARTIFACT.counts.hosts.toLocaleString("en-US")} sellers.`, {
    hosts: ARTIFACT.counts.hosts,
    sellerCount: ARTIFACT.seller.count,
  });
  assert.ok(
    problems.some((problem) => /over the/.test(problem) || /not the price \+ 402 \+ payee count/.test(problem)),
    problems.join("\n"),
  );
});

test("the seller sentence with its negation passes", () => {
  assert.deepEqual(
    funnelSurfaceProblems(ARTIFACT.seller.sentence, { hosts: ARTIFACT.counts.hosts, sellerCount: ARTIFACT.seller.count }),
    [],
  );
});

test("a sentence that calls the lastCheck-less hosts dead is refused, and 'unchecked, not dead' passes", () => {
  const options = { hosts: ARTIFACT.counts.hosts, sellerCount: ARTIFACT.seller.count };
  const dead = funnelSurfaceProblems("1,456 hosts have no lastCheck and are dead.", options);
  assert.ok(dead.some((problem) => /dead/.test(problem)), dead.join("\n"));
  assert.deepEqual(funnelSurfaceProblems("1,456 hosts have no lastCheck at all — unchecked, not dead.", options), []);
});
