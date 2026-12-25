#!/usr/bin/env node
/**
 * Negative fixture for `check-social-claims.mjs` (#1958).
 *
 * A guard that has only ever passed is an assumption. These cases load the real social notes,
 * prove the baseline is green, then remove one required fact or add a presence/verified claim
 * and assert the check names the file.
 *
 *   node --test scripts/check-social-claims.test.mjs
 */
import assert from "node:assert/strict";
import test from "node:test";

import { FACTS, evaluateSocialClaims, loadSocialFiles } from "./check-social-claims.mjs";

const ROOT = new URL("..", import.meta.url).pathname;

test("the committed tree passes and every social note was checked", () => {
  const files = loadSocialFiles(ROOT);
  const { problems, checked } = evaluateSocialClaims(files);
  assert.deepEqual(problems, []);
  assert.ok(checked >= 8, `expected README, package READMEs, launch note, docs note and manifest, found ${checked}`);
});

test("a README without the last-post date fails", () => {
  const files = loadSocialFiles(ROOT);
  const before = files.get("README.md");
  files.set("README.md", before.replace(FACTS.lastPostDate, "recently"));
  const { problems } = evaluateSocialClaims(files);
  assert.match(problems.join("\n"), /README\.md: omits the last-post date 2026-11-18/);
});

test("a package README without the account fails", () => {
  const files = loadSocialFiles(ROOT);
  const before = files.get("packages/mcp/README.md");
  files.set("packages/mcp/README.md", before.replaceAll(FACTS.handle, "our account"));
  const { problems } = evaluateSocialClaims(files);
  assert.match(problems.join("\n"), /packages\/mcp\/README\.md: names X without the account @paystage_xyz/);
});

test("a note that claims an active presence fails", () => {
  const files = loadSocialFiles(ROOT);
  const before = files.get("README.md");
  files.set("README.md", `${before}\nFollow us on X for updates.\n`);
  const { problems } = evaluateSocialClaims(files);
  assert.match(problems.join("\n"), /README\.md: claims an active presence/);
});

test("a note that claims verified ownership fails", () => {
  const files = loadSocialFiles(ROOT);
  const before = files.get("launch/promote-to-agents.md");
  files.set("launch/promote-to-agents.md", `${before}\nOwnership is verified by X.\n`);
  const { problems } = evaluateSocialClaims(files);
  assert.match(problems.join("\n"), /launch\/promote-to-agents\.md: claims verified ownership/);
});

test("the landing page dropping the last-post date fails", () => {
  const files = loadSocialFiles(ROOT);
  const before = files.get("apps/console/src/app/page.tsx");
  files.set("apps/console/src/app/page.tsx", before.replaceAll("social.lastPost.date", "social.label"));
  const { problems } = evaluateSocialClaims(files);
  assert.match(problems.join("\n"), /page\.tsx: the landing page does not render the last-post date/);
});
