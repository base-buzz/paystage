/**
 * #1910 / R833: a directory price is a dated quote and the live 402 is the authority.
 *
 * Run with `node --test scripts/directory-prices.test.mjs` (wired into `ci-local`).
 *
 * The fixture is the finding in miniature: `orth-predictleads` quotes a moving price on a placeholder
 * path (flat $0.04, live $0.872 then $0.436), `fixed-agrees` matches, `stale-fixed` says $0.002 while its
 * 402 says $0.001, and `unreadable` names its cause instead of a price. Each case pins one rule, and the
 * broken copies prove the validator fails rather than passes by default.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  DYNAMIC_LABEL,
  amountFromAccepts,
  concretize,
  hasPlaceholder,
  priceCellText,
  validateDirectoryPrices,
  verdictFor,
} from "./lib/directory-prices.mjs";

const HERE = import.meta.dirname;
const fixture = () => JSON.parse(readFileSync(join(HERE, "fixtures/directory-prices/rows.json"), "utf8"));
const clone = () => structuredClone(fixture());
const rowOf = (snapshot, host) => snapshot.rows.find((row) => row.host === host);

test("the fixture reports exactly the one stale fixed price, and nothing else", () => {
  const problems = validateDirectoryPrices(fixture());
  assert.ok(problems.length > 0, "the stale fixture must be refused");
  assert.ok(problems.every((problem) => problem.includes("stale-fixed.example")), problems.join("\n"));
  assert.ok(problems.some((problem) => /stale fixed price/.test(problem)));
  const snapshot = fixture();
  assert.equal(rowOf(snapshot, "orth-predictleads.example").dynamic, true);
  assert.equal(rowOf(snapshot, "fixed-agrees.example").live.verdict, "agrees");
  assert.equal(rowOf(snapshot, "unreadable.example").live.amountUsd, null);
});

test("a dynamic row renders the varies label and never a flat amount", () => {
  const row = rowOf(fixture(), "orth-predictleads.example");
  assert.match(priceCellText(row), new RegExp(DYNAMIC_LABEL.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
  assert.doesNotMatch(priceCellText(row), /\$0\.0400/);
});

test("a fixed stale price fails the check, naming the directory and the live 402", () => {
  const snapshot = clone();
  const row = rowOf(snapshot, "stale-fixed.example");
  row.live.verdict = "agrees"; // a writer that hides the disagreement
  const problems = validateDirectoryPrices(snapshot);
  assert.ok(problems.some((problem) => /stale fixed price/.test(problem) && problem.includes("stale-fixed.example")), problems.join("\n"));
});

test("a dynamic row whose verdict claims agreement fails the check", () => {
  const snapshot = clone();
  rowOf(snapshot, "orth-predictleads.example").live.verdict = "agrees";
  const problems = validateDirectoryPrices(snapshot);
  assert.ok(problems.some((problem) => /dynamic row/.test(problem)), problems.join("\n"));
});

test("a row without quotedAt, or without two probes, fails the check", () => {
  const noDate = clone();
  delete rowOf(noDate, "fixed-agrees.example").quotedAt;
  assert.ok(validateDirectoryPrices(noDate).some((problem) => /quotedAt/.test(problem)));

  const oneProbe = clone();
  rowOf(oneProbe, "fixed-agrees.example").live.probes = [rowOf(oneProbe, "fixed-agrees.example").live.probes[0]];
  assert.ok(validateDirectoryPrices(oneProbe).some((problem) => /two probes/.test(problem)));
});

test("two differing probes on a row not marked dynamic is a failure, not a rounding difference", () => {
  const snapshot = clone();
  const row = rowOf(snapshot, "fixed-agrees.example");
  row.dynamic = false;
  row.live.probes[1].amountUsd = 0.003;
  row.live.probes[1].amountAtomic = "3000";
  assert.ok(validateDirectoryPrices(snapshot).some((problem) => /not marked dynamic/.test(problem)));
});

test("an unreadable row keeps a cause and is never priced at zero", () => {
  const snapshot = clone();
  const row = rowOf(snapshot, "unreadable.example");
  row.live.cause = null;
  assert.ok(validateDirectoryPrices(snapshot).some((problem) => /names no cause/.test(problem)));
  assert.equal(rowOf(fixture(), "unreadable.example").priceUsd > 0, true);
});

test("micro-USD decides agreement: $0.001 vs $0.0010 agrees, $0.001 vs $0.002 does not", () => {
  assert.equal(verdictFor({ dynamic: false, directoryUsd: 0.001, liveUsd: 0.001 }), "agrees");
  assert.equal(verdictFor({ dynamic: false, directoryUsd: 0.002, liveUsd: 0.001 }), "mismatch");
  assert.equal(verdictFor({ dynamic: false, directoryUsd: 0.002, liveUsd: 0.001, refreshed: true }), "refreshed");
  assert.equal(verdictFor({ dynamic: true, directoryUsd: 0.04, liveUsd: 0.872 }), "varies");
  assert.equal(verdictFor({ dynamic: false, directoryUsd: 0.04, liveUsd: null, readable: false }), "unreadable");
});

test("a placeholder path is recognised and filled, so orth-predictleads is read at a real path", () => {
  const url = "https://orth-predictleads.example/predictleads/v3/companies/:company_id_or_domain/similar_companies";
  assert.equal(hasPlaceholder(url), true);
  assert.equal(concretize(url, ["acme.com"]), "https://orth-predictleads.example/predictleads/v3/companies/acme.com/similar_companies");
  assert.equal(hasPlaceholder("https://api.example.test/v1/weather"), false);
});

test("the amount comes from a 6-decimal accepts[] entry, and an unknown asset is null rather than 0", () => {
  const usdc = amountFromAccepts([{ asset: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913", amount: "2000", network: "eip155:8453" }]);
  assert.equal(usdc.amountUsd, 0.002);
  assert.equal(amountFromAccepts([{ asset: "0xdead", amount: "2000" }]), null);
  assert.equal(amountFromAccepts([]), null);
});
