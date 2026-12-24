/**
 * #1830 / R788 — the payee-source-sets guard's negative cases.
 *
 * A record that drops either source's difference, the treasury label or the x402-share caveat
 * must fail; a rendered panel that prints a set without the difference or the caveats must fail
 * too. Offline, committed bytes only.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  RESEARCH_FILE,
  derivePayeeSourceSets,
  publishedPayeeSetProblems,
  sourceSetProblems,
  sourceSetSurfaceProblems,
} from "./lib/market-payee-source-sets.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const research = JSON.parse(readFileSync(join(ROOT, RESEARCH_FILE), "utf8"));
const record = derivePayeeSourceSets(research);

const validSurface = `
  import { treasuryCaveatSentence, x402ShareCaveatSentence } from "@/lib/market-payee-source-sets";
  <section data-payee-source-sets>
    <p data-payee-source-challenge={row.host}>{row.challengeCount}</p>
    <p data-payee-source-report={row.host}>{row.reportCount}</p>
    <p data-payee-source-report-only={row.host}>{row.reportOnlyCount}</p>
    <p>{treasuryCaveatSentence()}</p>
    <p>{x402ShareCaveatSentence()}</p>
  </section>
`;

test("the committed record derives cleanly from R788", () => {
  assert.deepEqual(sourceSetProblems(record), []);
  assert.deepEqual(publishedPayeeSetProblems(record), []);
  assert.equal(record.hosts.length, 10);
  assert.equal(record.totals.hostsAgree, 7);
  assert.equal(record.totals.reportOnlyEntries, 9);
});

test("a record without the x402-share caveat fails", () => {
  const broken = structuredClone(record);
  delete broken.caveats.x402Share;
  assert.ok(sourceSetProblems(broken).some((problem) => /x402-share/i.test(problem)), sourceSetProblems(broken).join("\n"));
});

test("a record without the treasury label fails", () => {
  const broken = structuredClone(record);
  delete broken.caveats.treasury;
  assert.ok(sourceSetProblems(broken).some((problem) => /treasury/i.test(problem)), sourceSetProblems(broken).join("\n"));
});

test("a moonbeam difference that shrinks or grows fails", () => {
  const broken = structuredClone(record);
  const moonbeam = broken.hosts.find((row) => row.host === "next.moonbeam.network");
  moonbeam.reportOnly = moonbeam.reportOnly.slice(0, 5);
  moonbeam.reportOnlyCount = 5;
  assert.ok(
    publishedPayeeSetProblems(broken).some((problem) => /next\.moonbeam\.network has 5 report-only/.test(problem)),
    publishedPayeeSetProblems(broken).join("\n"),
  );
});

test("a host whose challenge was unread is not marked readable", () => {
  const surplus = record.hosts.find((row) => row.host === "api.surplusintelligence.ai");
  assert.equal(surplus.challengeRead, false);
  assert.equal(surplus.agrees, false);
  const lie = structuredClone(record);
  lie.hosts.find((row) => row.host === "api.surplusintelligence.ai").challengeRead = true;
  assert.ok(
    publishedPayeeSetProblems(lie).some((problem) => /must not be marked as a readable challenge/.test(problem)),
    publishedPayeeSetProblems(lie).join("\n"),
  );
});

test("a report-only entry with no class fails the derivation's guard", () => {
  const broken = structuredClone(record);
  const vapi = broken.hosts.find((row) => row.host === "api.vapinetwork.ai");
  vapi.reportOnly[0].class = "mystery";
  assert.ok(sourceSetProblems(broken).some((problem) => /not classified/.test(problem)), sourceSetProblems(broken).join("\n"));
});

test("the surface guard accepts a wired panel and rejects one missing the difference or a caveat", () => {
  assert.deepEqual(sourceSetSurfaceProblems(validSurface), []);
  const noDifference = validSurface.replace(/data-payee-source-report-only[^\n]*\n/, "");
  assert.ok(sourceSetSurfaceProblems(noDifference).some((problem) => /difference/.test(problem)));
  const noShare = validSurface.replace(/<p>\{x402ShareCaveatSentence\(\)\}<\/p>/, "");
  assert.ok(sourceSetSurfaceProblems(noShare).some((problem) => /x402-share/.test(problem)));
  const noTreasury = validSurface.replace(/<p>\{treasuryCaveatSentence\(\)\}<\/p>/, "");
  assert.ok(sourceSetSurfaceProblems(noTreasury).some((problem) => /treasury/.test(problem)));
  const noChallenge = validSurface.replace(/data-payee-source-challenge[^\n]*\n/, "");
  assert.ok(sourceSetSurfaceProblems(noChallenge).some((problem) => /challenge/.test(problem)));
});
