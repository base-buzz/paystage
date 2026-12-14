#!/usr/bin/env node
/**
 * #1154 — generate the per-seller outreach notes from the committed payee sweep and volume capture.
 *
 *   node scripts/gen-seller-outreach.mjs                 # write docs/outreach/seller-notes.generated.json + top-50.md
 *   node scripts/gen-seller-outreach.mjs --check         # re-derive both files; exit 10 when out of step
 *   node scripts/gen-seller-outreach.mjs --queue         # print the next manual batch (at most 50 uncontacted sellers)
 *   node scripts/gen-seller-outreach.mjs --queue --limit 10 --out docs/outreach/next-batch.md
 *   node scripts/gen-seller-outreach.mjs --note ax1-new.vercel.app   # print one seller's subject and body
 *
 * The note is a finding about the seller's own business — payee, 7-day transfers, distinct payer wallets and
 * the top-1 payer share where measured — not a pitch. **Nothing is sent by this script.** There is no mail
 * client, no socket and no bulk loop: the next batch can be printed as a file and each note is hand-sent,
 * then recorded in `docs/outreach/reply-log.jsonl` with `scripts/seller-outreach-log.mjs`.
 *
 * Exit 0 written / in step · 10 --check is out of step · 2 an input is unreadable or a batch limit is invalid.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import {
  BATCH_SIZE,
  DEFAULT_CAMPAIGN,
  SELLER_OUTREACH_SCHEMA,
  TOP_N,
  buildOutreachArtefact,
  formatNotesMarkdown,
  parseLog,
  rankSellers,
  renderSellerNote,
  selectBatch,
  topSellers,
  validateOutreachArtefact,
} from "./lib/seller-outreach.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SWEEP = join(ROOT, "apps/console/src/lib/payee-sweep.generated.json");
const VOLUME = join(ROOT, "apps/console/src/lib/market-payees.volume.json");
const CONCENTRATION = join(ROOT, "apps/console/src/lib/market-payer-concentration.generated.json");
const PAYEE_MARKET = join(ROOT, "apps/console/src/lib/market-payees.generated.json");
const OUT_DIR = process.env.PAYSTAGE_OUTREACH_DIR ?? join(ROOT, "docs/outreach");
const OUT_JSON = join(OUT_DIR, "seller-notes.generated.json");
const OUT_MD = join(OUT_DIR, "top-50.md");
const LOG = process.env.PAYSTAGE_SELLER_OUTREACH_LOG ?? join(OUT_DIR, "reply-log.jsonl");

const args = process.argv.slice(2);
const CHECK = args.includes("--check");
const QUEUE = args.includes("--queue");
const NOTE = args.includes("--note");
const argValue = (name, fallback = null) => {
  const index = args.indexOf(`--${name}`);
  return index >= 0 && index + 1 < args.length ? args[index + 1] : fallback;
};

const fail = (code, message) => {
  console.error(message);
  process.exit(code);
};

const readJson = (path, label, { optional = false } = {}) => {
  if (!existsSync(path)) {
    if (optional) return null;
    fail(2, `seller-outreach: no ${label} at ${path}`);
  }
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    fail(2, `seller-outreach: ${label} is not readable JSON — ${error instanceof Error ? error.message : String(error)}`);
  }
};

const sweep = readJson(SWEEP, "payee sweep");
const volume = readJson(VOLUME, "volume capture");
const concentration = readJson(CONCENTRATION, "payer-concentration sample", { optional: true });

function serialiseArtefact(artefact) {
  return `${JSON.stringify(artefact, null, 2)}\n`;
}

function parityProblems(artefact) {
  const market = readJson(PAYEE_MARKET, "payee market", { optional: true });
  if (!market || !Array.isArray(market.payees)) return [];
  const problems = [];
  const expected = market.payees.slice(0, TOP_N);
  if (expected.length !== artefact.notes.length) {
    return [`payee market has ${expected.length} top rows, notes have ${artefact.notes.length}`];
  }
  expected.forEach((row, index) => {
    const note = artefact.notes[index];
    if (note.payee !== row.address) problems.push(`rank ${index + 1}: note payee ${note.payee} != payee market ${row.address}`);
    if (note.transfers7d !== row.transfers7d) problems.push(`rank ${index + 1}: note transfers ${note.transfers7d} != payee market ${row.transfers7d}`);
  });
  return problems;
}

if (NOTE) {
  const ref = argValue("note");
  if (!ref) fail(2, "seller-outreach: --note needs a hostname or payee address");
  const ranked = rankSellers(sweep, volume, concentration);
  const query = String(ref).trim().toLowerCase();
  const seller = ranked.find((row) => row.payee === query || row.hosts.includes(query) || row.primaryHost === query);
  if (!seller) fail(2, `seller-outreach: ${ref} is not a seller in the sweep + capture join`);
  const note = renderSellerNote(seller, { captureAt: volume?.capture?.at ?? null });
  console.log(`Subject: ${note.subject}\n\n${note.body}`);
  process.exit(0);
}

if (QUEUE) {
  const rawLimit = argValue("limit", String(BATCH_SIZE));
  const limit = Number(rawLimit);
  if (!Number.isInteger(limit) || limit < 1 || limit > BATCH_SIZE) {
    fail(2, `seller-outreach: the send is ${BATCH_SIZE} at a time; --limit must be an integer from 1 to ${BATCH_SIZE}`);
  }
  const entries = existsSync(LOG) ? parseLog(readFileSync(LOG, "utf8")) : [];
  const ranked = rankSellers(sweep, volume, concentration);
  const batch = selectBatch(ranked, entries, { limit });
  const captureAt = volume?.capture?.at ?? null;
  const lines = [
    `# Next manual seller-outreach batch — ${batch.length} of at most ${BATCH_SIZE} uncontacted sellers`,
    "",
    `Campaign: ${argValue("campaign", DEFAULT_CAMPAIGN)} · source capture ${captureAt ?? "dated"} · nothing is sent by this repo.`,
    "Hand-send each note through a public channel, then record it with `node scripts/seller-outreach-log.mjs --sent` (names the sending identity).",
    "",
  ];
  for (const seller of batch) {
    const note = renderSellerNote(seller, { captureAt });
    lines.push("---", "", `## ${seller.rank}. ${seller.primaryHost} — ${seller.payee}`, "", `**Subject:** ${note.subject}`, "", "```text", note.body, "```", "");
  }
  const text = `${lines.join("\n").trim()}\n`;
  const out = argValue("out");
  if (out) {
    mkdirSync(dirname(resolve(out)), { recursive: true });
    writeFileSync(resolve(out), text);
    console.log(`seller-outreach: wrote ${batch.length} uncontacted seller note(s) to ${out}`);
  } else {
    process.stdout.write(text);
  }
  process.exit(0);
}

const artefact = buildOutreachArtefact(sweep, volume, concentration);
const problems = validateOutreachArtefact(artefact);
if (problems.length > 0) {
  fail(10, `seller-outreach: the generated artefact failed its own invariants:\n${problems.map((p) => `  - ${p}`).join("\n")}`);
}
for (const problem of parityProblems(artefact)) {
  fail(10, `seller-outreach: the notes disagree with the committed payee market — ${problem}`);
}
const jsonText = serialiseArtefact(artefact);
const mdText = formatNotesMarkdown(artefact);

if (CHECK) {
  if (!existsSync(OUT_JSON) || !existsSync(OUT_MD)) {
    fail(10, "seller-outreach: generated notes are missing — run node scripts/gen-seller-outreach.mjs");
  }
  if (readFileSync(OUT_JSON, "utf8") !== jsonText) {
    fail(10, "seller-outreach: docs/outreach/seller-notes.generated.json is out of date — run node scripts/gen-seller-outreach.mjs");
  }
  if (readFileSync(OUT_MD, "utf8") !== mdText) {
    fail(10, "seller-outreach: docs/outreach/top-50.md is out of date — run node scripts/gen-seller-outreach.mjs");
  }
  console.log(
    `seller-outreach: in step — ${artefact.summary.notes} unique sellers, capture ${artefact.summary.captureAt}, ` +
      `top-1 share ${artefact.summary.withTop1Share}/${artefact.summary.notes} measured (${artefact.summary.top1NotMeasured} not measured)`,
  );
  process.exit(0);
}

mkdirSync(OUT_DIR, { recursive: true });
writeFileSync(OUT_JSON, jsonText);
writeFileSync(OUT_MD, mdText);
console.log(
  `seller-outreach: wrote ${artefact.summary.notes} notes (${artefact.summary.distinctPayees} distinct payees) from ${artefact.ranking.sellersRanked} ranked sellers — ` +
    `capture ${artefact.summary.captureAt}, top-1 share ${artefact.summary.withTop1Share}/${artefact.summary.notes} measured`,
);
