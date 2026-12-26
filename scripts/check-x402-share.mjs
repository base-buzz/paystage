#!/usr/bin/env node
/**
 * #683's guard: the x402 share is published with its window and its coverage, and nothing here can
 * quietly become a census or a hard-coded number.
 *
 * Checked, all static or committed bytes and **no network**:
 *
 *  1. the committed JSON is self-consistent — counts and value add up, shares re-derive, every point
 *     estimate lies inside its interval, the two windows are adjacent and do not overlap, and the
 *     block span matches the claimed clock window at the measured block time;
 *  2. the coverage line is present and says the 805-payee map makes the share a **floor**;
 *  3. the two-window reproduction verdict is present and agrees with the intervals;
 *  4. the measurement script is the only place with `eth_getLogs`, the pure lib and the test call no
 *     network, and the page renders the committed figure beside the market number;
 *  5. the figure is not a literal in the component — it is read from the generated JSON through the
 *     typed reader;
 *  6. (#975) the figure renders as a labelled fraction, not a bare percentage: both sides come from
 *     `shareFraction()`, the percentage only ever comes from that same object, and the rendered guard
 *     carries a fixture for each way that can break.
 *  7. (#1261) the share names its concentration in the same sentence: the JSON carries the top-seller
 *     share (by count and by value) and the excluding-top-seller share, `shareStatement()` renders
 *     `count X% · top-seller Y% · value Z%`, and the component renders it from the same artefact.
 *  8. (#2002) the share note states the calldata evidence: the committed evidence re-derives from
 *     R849's transcription (both the script and the app module derive it and must agree), the note
 *     names the calldata witness and says the HTTP PAYMENT-SIGNATURE header is not on chain, the
 *     rendered note carries the claim, and **a share claim that quotes no calldata evidence is red**.
 *
 * Runs in `scripts/ci-local.mjs`'s fast pass.
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { deriveEvidence, shareClaimProblem as scriptClaimProblem, sourceProblems } from "./lib/x402-share-calldata.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const FILES = {
  json: join(ROOT, "apps/console/src/lib/x402-share.generated.json"),
  lib: join(ROOT, "apps/console/src/lib/x402-share.ts"),
  component: join(ROOT, "apps/console/src/components/X402ShareFigure.tsx"),
  market: join(ROOT, "apps/console/src/components/board-site/MarketSections.tsx"),
  test: join(ROOT, "apps/console/tests/x402-share.test.ts"),
  calldataTest: join(ROOT, "apps/console/tests/x402-share-calldata.test.ts"),
  generator: join(ROOT, "bin/x402-share.mjs"),
  calldataSource: join(ROOT, "scripts/fixtures/x402-share-calldata.source.json"),
  calldataGenerated: join(ROOT, "apps/console/src/lib/x402-share-calldata.generated.json"),
  calldataLib: join(ROOT, "apps/console/src/lib/x402-share-calldata.ts"),
  calldataGenerator: join(ROOT, "scripts/gen-x402-share-calldata.mjs"),
  watchlist: join(ROOT, "apps/console/src/lib/payto-watchlist.generated.json"),
  directory: join(ROOT, "apps/console/src/lib/directory.generated.json"),
};
const failures = [];
const fail = (message) => failures.push(message);
const read = (path, label) => {
  if (!existsSync(path)) {
    fail(`${label} is missing at ${path}`);
    return "";
  }
  return readFileSync(path, "utf8");
};
const readJson = (path, label) => {
  const text = read(path, label);
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch (error) {
    fail(`${label} is not valid JSON: ${error instanceof Error ? error.message : String(error)}`);
    return null;
  }
};

const json = readJson(FILES.json, "the committed x402-share measurement");
const lib = read(FILES.lib, "the pure x402-share module");
const component = read(FILES.component, "the x402 share component");
const market = read(FILES.market, "the market tab");
const test = read(FILES.test, "the offline classification test");
const generator = read(FILES.generator, "the measurement generator");
const watchlist = readJson(FILES.watchlist, "the watched-payTo fixture");
const directory = readJson(FILES.directory, "the verified seller directory");

const tolerance = 1e-9;
const close = (a, b, scale = 1) => Math.abs(a - b) <= Math.max(0.01, Math.abs(scale) * tolerance);

if (json && watchlist) {
  if (json.schema !== "paystage-x402-share/v1") fail(`schema is "${json.schema}", not paystage-x402-share/v1`);
  if (!Array.isArray(json.windows) || json.windows.length < 2) fail("fewer than two windows — the second measurement is part of the done-when");
  if (!json.coverage || json.coverage.floor !== true) fail("coverage does not state that the share is a floor");
  const knownJoin = new Set((watchlist.addresses ?? []).map((entry) => String(entry?.payTo ?? "").toLowerCase()).filter(Boolean));
  const directoryPayees = new Set();
  for (const row of directory?.rows ?? []) {
    const payTo = typeof row?.payTo === "string" ? row.payTo.trim().toLowerCase() : "";
    if (!payTo) continue;
    directoryPayees.add(payTo);
    knownJoin.add(payTo);
  }
  if (!json.coverage || json.coverage.knownPayees !== knownJoin.size) {
    fail(`coverage names ${json.coverage?.knownPayees} payees but the watchlist + directory join covers ${knownJoin.size}`);
  }
  if (json.coverage?.watchlistPayees !== watchlist.addresses?.length) {
    fail(`coverage names ${json.coverage?.watchlistPayees} watchlist payees but the watchlist holds ${watchlist.addresses?.length}`);
  }
  if (json.coverage?.directoryPayees !== directoryPayees.size) {
    fail("coverage does not name the verified directory payee count");
  }
  if (typeof json.coverage?.statement !== "string" || !/floor/i.test(json.coverage.statement)) fail("the coverage statement does not say the share is a floor");
  if (!json.asset || json.asset.address?.toLowerCase() !== "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913") fail("the asset is not USDC on Base");
  if (json.asset?.decimals !== 6) fail("the asset does not declare 6 decimals");

  const windows = json.windows ?? [];
  for (const window of windows) {
    const at = `window ${window.id}`;
    if (!(window.fromBlock > 0) || !(window.toBlock >= window.fromBlock)) fail(`${at}: block range is invalid`);
    if (window.known.count + window.other.count !== window.transfers1h) fail(`${at}: known + other counts do not equal transfers`);
    if (!close(window.known.usd + window.other.usd, window.total.usd, window.total.usd)) fail(`${at}: known + other value does not equal total value`);
    if (window.known.atomic !== BigInt(window.known.atomic).toString()) fail(`${at}: known atomic is not an integer string`);
    if (window.other.atomic !== BigInt(window.other.atomic).toString()) fail(`${at}: other atomic is not an integer string`);
    if (Math.abs(window.shareByCount - window.known.count / window.transfers1h) > tolerance) fail(`${at}: count share does not re-derive`);
    if (Math.abs(window.shareByValue - window.known.usd / window.total.usd) > tolerance) fail(`${at}: value share does not re-derive`);
    const [countLo, countHi] = window.countInterval ?? [];
    if (!(countLo <= window.shareByCount && window.shareByCount <= countHi)) fail(`${at}: count share is outside its interval`);
    const [valueLo, valueHi] = window.valueInterval ?? [];
    if (!(valueLo <= window.shareByValue && window.shareByValue <= valueHi)) fail(`${at}: value share is outside its interval`);
    if (window.partial === true && !(window.failedChunks > 0)) fail(`${at}: labeled partial but no failed chunk is counted`);
    if (window.partial === false && window.failedChunks > 0) fail(`${at}: ${window.failedChunks} chunks failed but the window is not labeled partial`);
    if (!(window.transfers1h > 0)) fail(`${at}: no transfer — a share over nothing is not a measurement`);
    if (!Array.isArray(window.endpoints) || window.endpoints.length === 0) fail(`${at}: no endpoint named`);
    /** The block span must describe the clock window, not a 2 s assumption: 1 h at 0.2 s is ~18,000 blocks. */
    const spanSeconds = (window.toBlock - window.fromBlock + 1) * window.blockSeconds;
    const clockSeconds = (Date.parse(window.to) - Date.parse(window.from)) / 1000;
    if (Math.abs(spanSeconds - clockSeconds) > Math.max(120, clockSeconds * 0.05)) {
      fail(`${at}: ${Math.round(spanSeconds)} s of blocks for a ${Math.round(clockSeconds)} s window — the range and the clock disagree`);
    }
    if (!(Date.parse(window.to) > Date.parse(window.from))) fail(`${at}: the wall-clock window is not ordered`);
    /** #1261: every window carries the top-seller concentration and the excluding-top-seller share. */
    const concentration = window.concentration;
    if (!concentration || typeof concentration !== "object") {
      fail(`${at}: no top-seller concentration`);
    } else {
      const top = concentration.topSeller;
      if (window.known.count > 0 && !top) fail(`${at}: known transfers but no top seller named`);
      if (top) {
        if (!(top.count > 0) || top.count > window.known.count) fail(`${at}: top-seller count is not on the x402 side`);
        if (typeof top.payTo !== "string" || !/^0x[0-9a-f]{40}$/.test(top.payTo)) fail(`${at}: top-seller address is not lower-case EVM hex`);
        if (Math.abs(top.count / window.known.count - concentration.topSellerShareByCount) > tolerance) {
          fail(`${at}: top-seller count share does not re-derive`);
        }
        if (window.known.usd > 0 && Math.abs(top.usd / window.known.usd - concentration.topSellerShareByValue) > tolerance) {
          fail(`${at}: top-seller value share does not re-derive`);
        }
        if (top.count + concentration.excludingTopSellerCount !== window.known.count) {
          fail(`${at}: top seller + rest does not equal the known count`);
        }
        if (Math.abs(concentration.excludingTopSellerShareByCount - concentration.excludingTopSellerCount / window.transfers1h) > tolerance) {
          fail(`${at}: excluding-top-seller count share does not re-derive`);
        }
      } else if (concentration.topSellerShareByCount !== 0) {
        fail(`${at}: no top seller but non-zero concentration`);
      }
    }
  }
  const [a, b] = windows;
  if (a && b) {
    const overlap = !(b.toBlock < a.fromBlock || a.toBlock < b.fromBlock);
    if (overlap) fail("the two windows overlap in blocks — the second is not an independent measurement");
    if (Date.parse(a.from) !== Date.parse(b.to)) fail("the two windows are not adjacent hours");
    const gap = a.fromBlock - b.toBlock;
    if (gap !== 1) fail(`the two windows are not consecutive block ranges (gap ${gap})`);
  }

  const reproduction = json.reproduction;
  if (!reproduction || !reproduction.count || !reproduction.value) fail("the reproduction verdict is missing");
  else {
    if (typeof reproduction.summary !== "string" || reproduction.summary.length < 10) fail("the reproduction summary is missing");
    for (const side of ["count", "value"]) {
      const check = reproduction[side];
      const [lo, hi] = check.firstInterval ?? [];
      const inside = check.secondShare >= lo && check.secondShare <= hi;
      if (check.reproduced !== inside) fail(`reproduction.${side} does not agree with its interval`);
    }
  }
}

/** 2–3. Labels and the component's source shape. */
if (lib) {
  if (/\bfetch\s*\(/.test(lib)) fail("the pure module calls fetch — it must stay testable with committed bytes");
  if (!/FLOOR_LABEL/.test(lib) || !/floor/i.test(lib)) fail("the pure module has no floor label");
  if (!/wilsonInterval/.test(lib) || !/bootstrapShareInterval/.test(lib)) fail("the pure module has no count/value intervals");
  /* #975: the fraction and its two names are defined here, so the page cannot invent or drop them. */
  if (!/export function shareFraction/.test(lib)) fail("the pure module has no shareFraction() — the page would format its own numbers");
  if (!/FRACTION_LABELS/.test(lib) || !/all USDC transfers on Base/.test(lib)) fail("the pure module does not name the denominator (all USDC transfers on Base)");
  if (!/x402-known payTo transfers/.test(lib)) fail("the pure module does not name the numerator (x402-known payTo transfers)");
  if (!/does not add up/.test(lib)) fail("shareFraction does not refuse a fraction whose sides disagree with the window");
  /* #1261: the concentration statement and clause are helpers, so the page cannot retype them. */
  if (!/export function shareStatement/.test(lib)) fail("the pure module has no shareStatement() — the page would format its own count/top-seller/value line");
  if (!/top-seller \$\{formatSharePercent/.test(lib) || !/· value \$\{/.test(lib)) {
    fail("shareStatement does not format `count X% · top-seller Y% · value Z%`");
  }
  if (!/export function concentrationClause/.test(lib)) fail("the pure module has no concentrationClause()");
  if (!/export function excludingStatement/.test(lib)) fail("the pure module has no excludingStatement() even though the coverage text says the excluding figure is published beside it");
  if (!/publishes no top-seller concentration/.test(lib) || !/carries no top-seller concentration/.test(lib)) {
    fail("the pure module does not refuse a share with no concentration");
  }
}
if (component) {
  if (!/data-x402-share/.test(component)) fail("the component does not carry a data-x402-share marker");
  if (!/provenance\.floor/.test(component)) fail("the component does not render the floor label");
  if (!/readX402Share/.test(component)) fail("the component does not read the committed JSON through the typed reader");
  /* #975: the figure is a labelled fraction first; the percentage may only render beside it. */
  if (!/shareFraction\(windowA, "count"\)/.test(component) || !/shareFraction\(windowA, "value"\)/.test(component)) {
    fail("the component does not print the count and value fractions");
  }
  if (!/data-x402-share-fraction=\{fraction\.kind\}/.test(component)) fail("the component does not mark each fraction block");
  if (!/\{fraction\.text\}/.test(component)) fail("the component does not render the fraction's `N of M` text");
  if (!/\{fraction\.numeratorLabel\}/.test(component) || !/\{fraction\.denominatorLabel\}/.test(component)) {
    fail("the component renders the fraction without naming both sides");
  }
  if (!/\{fraction\.percent\}/.test(component)) fail("the component does not render the percentage beside the fraction");
  if (/formatSharePercent\(/.test(component)) fail("the component formats a percentage itself — every percentage must come from shareFraction, beside its fraction");
  if (!/data-x402-share-reproduction/.test(component) || !/windowB/.test(component)) fail("the component does not state the second window");
  /* #974: the number renders with its window, its source clause and the read date beside it. */
  if (!/data-x402-share-provenance/.test(component)) fail("the component does not carry a provenance marker beside the number");
  if (!/shareProvenance\(/.test(component)) fail("the component does not derive the window/method/read date from the artefact");
  if (!/\{provenance\.window\}/.test(component) || !/\{provenance\.method\}/.test(component) || !/\{provenance\.readDate\}/.test(component)) {
    fail("the component does not render the window, method and read date from shareProvenance");
  }
  if (!/data-x402-share-floor/.test(component)) fail("the component has no floor-label marker");
  if (!/\{provenance\.floor\}/.test(component)) fail("the floor label is not rendered from shareProvenance");
  /* #1261: the concentration figure is rendered from the same artefact in the same sentence. */
  if (!/shareStatement\(windowA\)/.test(component)) fail("the component does not render shareStatement(windowA)");
  if (!/excludingStatement\(windowA\)/.test(component)) fail("the component does not publish the excluding-top-seller figure its coverage sentence promises");
  if (!/data-x402-share-statement/.test(component)) fail("the component does not mark the count/top-seller/value statement");
  if (!/concentrationClause\(windowA, "count"\)/.test(component) || !/concentrationClause\(windowA, "value"\)/.test(component)) {
    fail("the component does not render the concentration clause beside the count and value fractions");
  }
  if (!/shareStatement\(windowB\)/.test(component)) fail("the second window does not state its own top-seller concentration");
}
if (market && !/X402ShareFigure/.test(market)) fail("the market tab does not render the x402 share figure");
if (market && !/<ReportedOrganicFigures[\s\S]{0,400}<X402ShareFigure/.test(market)) {
  fail("the x402 share does not sit beside the reported/organic market number");
}

/** 4. The test is offline, and the generator is the only network caller. */
if (test) {
  if (/\bfetch\s*\(/.test(test) || /http:\/\/|https:\/\//.test(test.replace(/https:\/\/example\.test/g, ""))) {
    fail("the test references a network endpoint — the classification test must run on literals");
  }
  if (!/decodeTransferLogs/.test(test)) fail("the test does not decode logs through the shared decoder");
  if (!/knownAddressSet|createShareAccumulator/.test(test)) fail("the test does not exercise the shared classification");
  /* #974: a rendered test must fail when the floor label, the window or the read date is dropped. */
  if (!/renderToStaticMarkup/.test(test)) fail("the test does not render the published block");
  if (!/data-x402-share-provenance/.test(test)) fail("the rendered test does not assert the provenance line");
  if (!/floor/i.test(test)) fail("the rendered test does not assert the floor label");
  if (!/read date/i.test(test)) fail("the rendered test does not assert the read date is required");
  /* #975: the guard reads rendered markup, and each failure mode has a fixture that turns it red. */
  if (!/assertFractionFirst/.test(test)) fail("the test does not assert the rendered block is a labelled fraction");
  if (!/prints no "N of M" fraction/.test(test)) fail("the test has no bare-percentage fixture turning the guard red");
  if (!/does not name its numerator/.test(test)) fail("the test has no missing-label fixture turning the guard red");
  if (!/does not equal the artefact/.test(test)) fail("the test has no wrong-fraction fixture turning the guard red");
  /* #1261: the rendered guard requires the concentration to sit beside every published share. */
  if (!/shareStatement/.test(test)) fail("the test does not assert the `count · top-seller · value` statement");
  if (!/top-seller/.test(test)) fail("the test does not assert the top-seller concentration is rendered");
  if (!/assertConcentrationEverywhere/.test(test)) fail("the test has no guard that every published share sentence carries its concentration");
}
if (generator) {
  const getLogs = (generator.match(/"eth_getLogs"/g) ?? []).length;
  if (getLogs !== 1) fail(`the generator has ${getLogs} eth_getLogs call sites; one filter per chunk is the strategy`);
  if (!/firstBlockAtOrAfter/.test(generator) || !/timestamp/.test(generator)) fail("the generator does not locate the window by timestamp");
  if (!/--check/.test(generator)) fail("the generator has no offline --check mode");
  if (/sendTransaction|writeContract|privateKey|mnemonic|signTransaction/.test(generator)) fail("the generator contains a wallet/payment path — this is read-only chain data");
}

/** 8. (#2002) The calldata evidence behind the share. */
const calldataSource = readJson(FILES.calldataSource, "the R849 calldata transcription");
const calldataGenerated = readJson(FILES.calldataGenerated, "the committed calldata evidence");
const calldataLib = read(FILES.calldataLib, "the calldata evidence reader");
const calldataTest = read(FILES.calldataTest, "the calldata evidence test");
const calldataGenerator = read(FILES.calldataGenerator, "the calldata evidence generator");
if (calldataSource) {
  for (const problem of sourceProblems(calldataSource)) fail(`calldata transcription: ${problem}`);
  let derived;
  try {
    derived = deriveEvidence(calldataSource);
  } catch (error) {
    fail(`calldata transcription does not derive: ${error instanceof Error ? error.message : String(error)}`);
  }
  if (derived && calldataGenerated) {
    /** The committed evidence must equal a fresh derivation, field for field. */
    if (JSON.stringify(derived) !== JSON.stringify(calldataGenerated)) {
      fail("the committed calldata evidence does not equal a fresh derivation — run `node scripts/gen-x402-share-calldata.mjs`");
    }
    const total = derived.band.transfers;
    for (const entry of derived.classes) {
      if (Math.abs(entry.share - entry.count / total) > 1e-12) fail(`calldata class ${entry.id}: share does not re-derive from its count`);
    }
    /** The witness is stated, and it says the header is not on chain. */
    const witness = derived.witness?.whatItDoesNotShow ?? "";
    if (!/PAYMENT-SIGNATURE/.test(witness)) fail("the calldata witness does not name the PAYMENT-SIGNATURE header");
    if (!/not on chain/.test(witness)) fail("the calldata witness does not say the PAYMENT-SIGNATURE header is not on chain");
    if (!/selector|calldata/i.test(derived.witness?.what ?? "")) fail("the calldata witness does not name the calldata selector");
    /** The claim quotes the evidence: EIP-3009 share, its fraction, the settlement path and the plain share. */
    const claim = derived.claim ?? "";
    if (!claim.includes(derived.transferWithAuthorization.sharePercent) || !claim.includes("EIP-3009 transferWithAuthorization")) {
      fail("the calldata claim does not quote the EIP-3009 share");
    }
    if (!claim.includes(`${derived.transferWithAuthorization.count.toLocaleString("en-US")} of ${total.toLocaleString("en-US")}`)) {
      fail("the calldata claim does not quote the EIP-3009 fraction");
    }
    if (derived.previousBand) {
      if (Math.abs(derived.previousBand.eip3009Share - derived.transferWithAuthorization.count / derived.previousBand.transfers) > 1e-12) {
        fail("the previous band's EIP-3009 share does not re-derive from its count");
      }
      if (!claim.includes(derived.previousBand.eip3009SharePercent)) {
        fail(`the calldata claim does not quote R849's stated ${derived.previousBand.eip3009SharePercent} against R796's ${derived.previousBand.transfers}`);
      }
    } else {
      fail("the calldata transcription no longer records R796's earlier band, so the row's stated 98.70% is not accounted for");
    }
    if (!claim.includes(derived.settlementPath.sharePercent) || !claim.includes("settlement path")) fail("the calldata claim does not quote the settlement path");
    if (!claim.includes(derived.plainTransfer.sharePercent) || !claim.includes("plain transfer")) fail("the calldata claim does not quote the plain-transfer share");
    if (derived.ax1.plainTransfer !== 0) fail(`the calldata evidence records ${derived.ax1.plainTransfer} plain transfers to AX1, not none`);
    if (derived.ax1.transferWithAuthorization !== derived.ax1.transfers) fail("AX1 is not wholly EIP-3009 in the calldata evidence");
    /** The guard's rule: a share claim with no calldata evidence is red. */
    if (scriptClaimProblem(derived.note) !== null) fail(`the calldata note: ${scriptClaimProblem(derived.note)}`);
    const bare = `The x402 share is ${derived.transferWithAuthorization.sharePercent} of transfers.`;
    if (scriptClaimProblem(bare) === null) fail("a share claim with no calldata evidence is not rejected");
    const unwitnessed = `The x402 share is ${derived.transferWithAuthorization.sharePercent} EIP-3009 of transfers.`;
    if (scriptClaimProblem(unwitnessed) === null) fail("a share claim with no calldata witness is not rejected");
  }
}
if (calldataLib) {
  if (!/shareClaimProblem/.test(calldataLib)) fail("the calldata reader has no shareClaimProblem() guard");
  if (!/PAYMENT-SIGNATURE/.test(calldataLib) || !/not on chain/.test(calldataLib)) {
    fail("the calldata reader does not state that the PAYMENT-SIGNATURE header is not on chain");
  }
  if (!/TRANSFER_WITH_AUTHORIZATION_SELECTOR/.test(calldataLib)) fail("the calldata reader does not name the EIP-3009 selector");
}
if (calldataTest) {
  if (!/shareClaimProblem/.test(calldataTest)) fail("the calldata test does not exercise the no-evidence guard");
  if (!/PAYMENT-SIGNATURE/.test(calldataTest)) fail("the calldata test does not assert the header is not on chain");
  if (!/renderToStaticMarkup/.test(calldataTest)) fail("the calldata test does not render the published note");
}
if (calldataGenerator && !/--check/.test(calldataGenerator)) fail("the calldata generator has no offline --check mode");
if (component) {
  if (!/data-x402-share-calldata/.test(component)) fail("the share component does not mark the calldata note");
  if (!/readCalldataEvidence/.test(component)) fail("the share component does not read the calldata evidence through its typed reader");
  if (!/\{shown\.claim\}/.test(component)) fail("the share component does not render the calldata claim");
  if (!/\{shown\.note\}/.test(component)) fail("the share component does not render the calldata witness note");
}

if (failures.length > 0) {
  console.error("check-x402-share: FAIL");
  for (const failure of failures) console.error(`  - ${failure}`);
  process.exit(1);
}
console.log(
  `check-x402-share: ok (${json?.windows?.length ?? 0} windows, ${json?.coverage?.knownPayees ?? 0} known payees, floor stated, fraction labelled)`,
);
