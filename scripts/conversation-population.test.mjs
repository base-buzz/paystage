/**
 * Fixtures for the conversation-author-population guard (#1948, R842).
 *
 * A conversation figure quoted without its author population fails; the same figure measured from the
 * top-20 seller handles (R770) passes; a drifted class split or a note missing the label fails; and the
 * CLI exits 10 on a bad fixture and 0 on a good one.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import {
  auditConversationArtifact,
  findUnlabelledConversationFigures,
  scanConversationFigures,
} from "./lib/conversation-population.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const ARTIFACT = JSON.parse(
  readFileSync(join(ROOT, "docs/research/payment-content-infra-sellers-2026-12-24.json"), "utf8"),
);
const NOTE = readFileSync(join(ROOT, "docs/research/payment-content-infra-sellers-2026-12-24.md"), "utf8");
const CLI = join(ROOT, "scripts/check-conversation-population.mjs");

test("a conversation figure without its author population fails; with top-20 seller handles (R770) it passes", () => {
  const bad = [
    "The x402 payment conversation is 55 of 65 infrastructure-seller mentions.",
    "The conversation has 122 agent mentions across the niche.",
    "65 payment mentions show what the market talks about.",
  ];
  for (const text of bad) {
    if (!/conversation/i.test(text)) continue;
    const problems = findUnlabelledConversationFigures("note.md", text);
    assert.equal(problems.length, 1, `expected a failure for: ${text}`);
  }

  const good = [
    "Measured from the top-20 seller handles (R770), 55 of 65 payment mentions are infrastructure sellers, 10 application sellers and 0 buyers.",
    "The payment conversation is seller/infrastructure content: author population is the 20 seller handles (R770), 88 posts, 65 payment mentions.",
  ];
  for (const text of good) {
    assert.deepEqual(findUnlabelledConversationFigures("note.md", text), [], text);
  }
});

test("ordinary prose with no conversation figure passes", () => {
  for (const text of [
    "A conversation about the measurement happens on the list page.",
    "The 20 seller handles posted 88 times about agents and payments.",
    "The payment conversation is mostly infrastructure sellers.",
  ]) {
    assert.deepEqual(findUnlabelledConversationFigures("note.md", text), [], text);
  }
});

test("the population must be in the same block, not another paragraph", () => {
  const text = [
    "The x402 payment conversation is 55 of 65 infrastructure-seller mentions.",
    "",
    "Author population: top-20 seller handles (R770).",
  ].join("\n");
  assert.equal(findUnlabelledConversationFigures("note.md", text).length, 1);
});

test("comments and fenced code are not published copy", () => {
  const source = [
    "// The conversation is 55 of 65 payment mentions.",
    "/**",
    " * The conversation has 122 agent mentions.",
    " */",
    "export const label = 'seller/infrastructure content';",
  ].join("\n");
  assert.deepEqual(scanConversationFigures("page.tsx", source), []);

  const md = "```\nThe conversation is 55 of 65 payment mentions.\n```\n";
  assert.deepEqual(scanConversationFigures("note.md", md), []);
});

test("the committed R842 artifact re-derives and the committed note carries the full label", () => {
  assert.deepEqual(auditConversationArtifact(ARTIFACT, NOTE), []);

  const drifted = structuredClone(ARTIFACT);
  drifted.classes.infrastructure.paymentMentions = 54;
  drifted.classes.infrastructure.handles[0].paymentMentions = 19;
  const driftProblems = auditConversationArtifact(drifted, NOTE);
  assert.ok(driftProblems.some((problem) => /infrastructure class/.test(problem)));
  assert.ok(driftProblems.some((problem) => /do not sum to the handle total/.test(problem)));

  const buyer = structuredClone(ARTIFACT);
  buyer.classes.buyers.paymentMentions = 1;
  buyer.classes.buyers.handles = [{ handle: "someone", paymentMentions: 1 }];
  assert.ok(auditConversationArtifact(buyer, NOTE).some((problem) => /buyers class/.test(problem)));

  const unlabeled = NOTE.replace("top-20 seller handles", "the sample").replaceAll("top-20 seller handles", "the sample");
  assert.ok(auditConversationArtifact(ARTIFACT, unlabeled).some((problem) => /top-20 seller handles/.test(problem)));
});

test("CLI exits 10 on an unlabelled conversation figure and 0 on a labelled one", () => {
  const badDir = join(ROOT, "scripts/fixtures/conversation-population/bad");
  let status = 0;
  try {
    execFileSync(process.execPath, [CLI, "--fixture", badDir], { encoding: "utf8", stdio: "pipe" });
  } catch (error) {
    status = error.status;
  }
  assert.equal(status, 10);

  const goodDir = join(ROOT, "scripts/fixtures/conversation-population/good");
  const out = execFileSync(process.execPath, [CLI, "--fixture", goodDir], { encoding: "utf8", stdio: "pipe" });
  assert.match(out, /conversation-population: ok/);
});
