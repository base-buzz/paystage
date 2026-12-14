#!/usr/bin/env node
/**
 * #1154 — the manual seller-outreach log: record a hand-sent note, attach a reply, and record the reply rate.
 *
 *   node scripts/seller-outreach-log.mjs --sent --seller <host|payee> --channel email \
 *     --url https://seller.example/ --identity "<sending identity named by the operator>" --note "sent from ..."
 *   node scripts/seller-outreach-log.mjs --reply --seller <host|payee> --status replied --note "they replied ..."
 *   node scripts/seller-outreach-log.mjs --report          # print and re-record docs/outreach/reply-rate.json
 *   node scripts/seller-outreach-log.mjs --check           # re-derive the log and reply-rate file; exit 10 when out of step
 *
 * The log is append-only JSONL at `docs/outreach/reply-log.jsonl`. Three rules are encoded rather than trusted:
 *
 *   - **the send is manual and the operator names the sending identity** before a contact can be logged;
 *   - **no seller is contacted twice** — a second `--sent` for the same payee or any alias host is refused,
 *     across every campaign, and a reply cannot be logged without a matching sent contact;
 *   - **the reply rate is recorded, not remembered** — `replied / sent` per campaign and per batch, with n,
 *     written to `docs/outreach/reply-rate.json`; zero sent is `null`, never `0.0%`.
 *
 * Exit 0 recorded/in step · 1 refused (duplicate, missing identity, reply without send) · 2 unreadable input.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import {
  DEFAULT_CAMPAIGN,
  REPLY_STATUSES,
  buildReplyRate,
  logReply,
  logSent,
  parseLog,
  rankSellers,
  serialiseLog,
  validateReplyLog,
} from "./lib/seller-outreach.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SWEEP = join(ROOT, "apps/console/src/lib/payee-sweep.generated.json");
const VOLUME = join(ROOT, "apps/console/src/lib/market-payees.volume.json");
const CONCENTRATION = join(ROOT, "apps/console/src/lib/market-payer-concentration.generated.json");
const OUT_DIR = process.env.PAYSTAGE_OUTREACH_DIR ?? join(ROOT, "docs/outreach");

const args = process.argv.slice(2);
const argValue = (name, fallback = null) => {
  const index = args.indexOf(`--${name}`);
  return index >= 0 && index + 1 < args.length ? args[index + 1] : fallback;
};
const LOG = argValue("log", process.env.PAYSTAGE_SELLER_OUTREACH_LOG ?? join(OUT_DIR, "reply-log.jsonl"));
const RATE = argValue("rate", process.env.PAYSTAGE_SELLER_OUTREACH_RATE ?? join(OUT_DIR, "reply-rate.json"));
const CAMPAIGN = argValue("campaign", DEFAULT_CAMPAIGN);
const SENT = args.includes("--sent");
const REPLY = args.includes("--reply");
const REPORT = args.includes("--report");
const CHECK = args.includes("--check");

const fail = (code, message) => {
  console.error(message);
  process.exit(code);
};

const readJson = (path, label) => {
  if (!existsSync(path)) fail(2, `seller-outreach-log: no ${label} at ${path}`);
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    fail(2, `seller-outreach-log: ${label} is not readable JSON — ${error instanceof Error ? error.message : String(error)}`);
  }
};

const readEntries = () => {
  if (!existsSync(LOG)) return [];
  try {
    return parseLog(readFileSync(LOG, "utf8"));
  } catch (error) {
    fail(2, `seller-outreach-log: ${error instanceof Error ? error.message : String(error)}`);
  }
};

const writeRate = (rate) => {
  mkdirSync(dirname(RATE), { recursive: true });
  writeFileSync(RATE, `${JSON.stringify(rate, null, 2)}\n`);
};

const printRate = (rate) => {
  const line = (block) =>
    `  ${block.campaign}: ${block.sent} sent · ${block.replied} replied · ${block.bounced} bounced · ${block.declined} declined · ` +
    `reply rate ${block.replyRatePct} (n=${block.sent})`;
  console.log("seller-outreach reply rate");
  console.log(line(rate.current));
  for (const batch of rate.current.batches) {
    console.log(
      `    batch ${batch.batch}: ${batch.sent} sent · ${batch.replied} replied · reply rate ${batch.replyRatePct} (n=${batch.sent})`,
    );
  }
  for (const block of rate.campaigns) {
    if (block.campaign === rate.current.campaign) continue;
    console.log(line(block));
  }
  console.log(
    `  overall: ${rate.overall.sent} sent · ${rate.overall.replied} replied · reply rate ${rate.overall.replyRatePct} (n=${rate.overall.sent})`,
  );
};

if (CHECK) {
  if (!existsSync(LOG)) fail(10, `seller-outreach-log: no reply log at ${LOG}`);
  const entries = readEntries();
  const problems = validateReplyLog(entries);
  if (problems.length > 0) fail(10, `seller-outreach-log: the log fails its rules:\n${problems.map((p) => `  - ${p}`).join("\n")}`);
  const rate = buildReplyRate(entries, { currentCampaign: CAMPAIGN });
  if (!existsSync(RATE)) fail(10, "seller-outreach-log: docs/outreach/reply-rate.json is missing — run --report");
  let committed;
  try {
    committed = JSON.parse(readFileSync(RATE, "utf8"));
  } catch (error) {
    fail(2, `seller-outreach-log: reply-rate record is not JSON — ${error instanceof Error ? error.message : String(error)}`);
  }
  if (JSON.stringify(committed) !== JSON.stringify(rate)) {
    fail(10, "seller-outreach-log: docs/outreach/reply-rate.json is out of step with the log — run node scripts/seller-outreach-log.mjs --report");
  }
  printRate(rate);
  console.log(
    `seller-outreach-log: in step — ${entries.filter((entry) => entry.type === "contact" || entry.type === undefined).length} contact(s), ` +
      `no duplicate seller, reply rate recorded`,
  );
  process.exit(0);
}

if (SENT || REPLY) {
  const sweep = readJson(SWEEP, "payee sweep");
  const volume = readJson(VOLUME, "volume capture");
  const concentration = existsSync(CONCENTRATION) ? readJson(CONCENTRATION, "payer-concentration sample") : null;
  const ranked = rankSellers(sweep, volume, concentration);
  const entries = readEntries();
  const sellerRef = argValue("seller");
  const note = argValue("note");
  const at = argValue("at", new Date().toISOString());
  try {
    let next;
    let entry;
    if (SENT) {
      const result = logSent(entries, ranked, {
        sellerRef,
        channel: argValue("channel"),
        url: argValue("url"),
        identity: argValue("identity"),
        note,
        campaign: CAMPAIGN,
        at,
      });
      ({ entries: next, entry } = result);
    } else {
      const status = argValue("status");
      if (!REPLY_STATUSES.includes(status)) {
        fail(2, `seller-outreach-log: --reply needs --status ${REPLY_STATUSES.join(" | ")}`);
      }
      const result = logReply(entries, ranked, { sellerRef, status, note, campaign: CAMPAIGN, at });
      ({ entries: next, entry } = result);
    }
    mkdirSync(dirname(LOG), { recursive: true });
    writeFileSync(LOG, serialiseLog(next));
    const rate = buildReplyRate(next, { currentCampaign: CAMPAIGN });
    writeRate(rate);
    console.log(
      `seller-outreach-log: ${entry.type} ${entry.status} · ${entry.seller}${entry.payee ? ` (${entry.payee})` : ""} · ` +
        `campaign ${entry.campaign}${entry.batch ? ` batch ${entry.batch}` : ""} · reply rate ${rate.current.replyRatePct} (n=${rate.current.sent})`,
    );
    process.exit(0);
  } catch (error) {
    fail(1, error instanceof Error ? error.message : String(error));
  }
}

if (REPORT || args.length === 0) {
  const entries = readEntries();
  const problems = validateReplyLog(entries);
  if (problems.length > 0) {
    for (const problem of problems) console.error(`seller-outreach-log: ${problem}`);
    process.exit(1);
  }
  const rate = buildReplyRate(entries, { currentCampaign: CAMPAIGN });
  writeRate(rate);
  printRate(rate);
  process.exit(0);
}

fail(2, "seller-outreach-log: use --sent, --reply, --report or --check (see docs/runbooks/seller-outreach.md)");
