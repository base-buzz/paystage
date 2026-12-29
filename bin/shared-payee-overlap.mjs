#!/usr/bin/env node
/**
 * Build the committed shared-payee overlap record for row #1949 (R807, read 2026-12-24).
 *
 * R807's capture (`r807-overlap-senders-2026-12-24.json`) carries the numbers; the two full
 * addresses and the shared row's host grouping come from R793 and R241. This script mirrors the
 * capture into `apps/console/src/lib/shared-payee-overlap.generated.json`, refuses to write a
 * record whose figures disagree with the capture, and derives every label from the figures so a
 * number cannot be typed into copy.
 *
 *   node bin/shared-payee-overlap.mjs \
 *     --r807 <ops-run>/docs/research/r807-overlap-senders-2026-12-24.json \
 *     --r793 <ops-run>/docs/research/r793-shared-vs-own-payee-2026-12-21.json \
 *     --r241 docs/state/r241-payer-overlap-2026-12-16.json \
 *     --out apps/console/src/lib/shared-payee-overlap.generated.json
 *
 *   node bin/shared-payee-overlap.mjs ... --check   # exit 1 if the committed file differs
 *
 * Exit 0 wrote/verified · 1 a count disagrees with R807 or the file drifted · 2 an input is unreadable.
 */
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";

const args = new Map();
for (let i = 2; i < process.argv.length; i += 1) {
  const arg = process.argv[i];
  if (!arg.startsWith("--")) continue;
  const next = process.argv[i + 1];
  if (next === undefined || next.startsWith("--")) args.set(arg, true);
  else {
    args.set(arg, next);
    i += 1;
  }
}

const need = (flag) => {
  const value = args.get(flag);
  if (typeof value !== "string" || value.length === 0) {
    console.error(`shared-payee-overlap: ${flag} <path> is required`);
    process.exit(2);
  }
  return value;
};

const R807_PATH = need("--r807");
const R793_PATH = need("--r793");
const R241_PATH = args.get("--r241") ?? "docs/state/r241-payer-overlap-2026-12-16.json";
const OUT_PATH = args.get("--out") ?? "apps/console/src/lib/shared-payee-overlap.generated.json";
const CHECK_ONLY = args.has("--check");

const readJson = (path, label) => {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    console.error(`shared-payee-overlap: cannot read ${label} at ${path}: ${error.message}`);
    process.exit(2);
  }
};

const r807 = readJson(R807_PATH, "R807 capture");
const r793 = readJson(R793_PATH, "R793 capture");
const r241 = readJson(R241_PATH, "R241 state");

const fail = (message) => {
  console.error(`shared-payee-overlap: ${message}`);
  process.exit(1);
};

const expect = (actual, wanted, label) => {
  if (actual !== wanted) fail(`${label} is ${JSON.stringify(actual)}, the R807 capture says ${JSON.stringify(wanted)}`);
};

/* The R807 figures this row's labels quote. Refuse a silently different capture. */
const six = r807.overlap_six ?? {};
const fortySix = r807.forty_six ?? {};
const sellerRows = r807.x402scan_seller_rows ?? {};

expect(six.transfers_7d, 15912, "overlap_six.transfers_7d");
expect(six.distinct_payees, 1374, "overlap_six.distinct_payees");
expect(six.to_shared, 27, "overlap_six.to_shared");
expect(six.to_own, 11, "overlap_six.to_own");
expect(six.x402scan_seller_payees, 744, "overlap_six.x402scan_seller_payees");
expect(six.transfers_to_sellers, 13423, "overlap_six.transfers_to_sellers");
expect(six.all_listed_x402scan_buyers, true, "overlap_six.all_listed_x402scan_buyers");
expect(Array.isArray(six.addresses) ? six.addresses.length : -1, 6, "overlap_six.addresses.length");
expect(Array.isArray(six.unique_sellers) ? six.unique_sellers.length : -1, 6, "overlap_six.unique_sellers.length");

const listedBuyers = fortySix.listed_buyers_of_shared;
expect(listedBuyers, 46, "forty_six.listed_buyers_of_shared");
expect(fortySix.transfers_7d, 18262, "forty_six.transfers_7d");
expect(fortySix.distinct_payees, 1436, "forty_six.distinct_payees");
expect(fortySix.to_shared, 188, "forty_six.to_shared");
expect(fortySix.to_own, 11, "forty_six.to_own");
expect(fortySix.x402scan_seller_payees, 765, "forty_six.x402scan_seller_payees");
expect(fortySix.transfers_to_sellers, 15357, "forty_six.transfers_to_sellers");

const sharedRow = sellerRows["0x480cd4"] ?? {};
const ownRow = sellerRows["0x3574"] ?? {};
expect(sharedRow.tx_count, 24, "x402scan seller row 0x480cd4.tx_count");
expect(sharedRow.unique_buyers, 10, "x402scan seller row 0x480cd4.unique_buyers");
expect(sharedRow.total_amount_usd, 23.662, "x402scan seller row 0x480cd4.total_amount_usd");
expect(ownRow.tx_count, 5, "x402scan seller row 0x3574.tx_count");
expect(ownRow.unique_buyers, 4, "x402scan seller row 0x3574.unique_buyers");
expect(ownRow.total_amount_usd, 0.007028, "x402scan seller row 0x3574.total_amount_usd");

const at = String(r807.at ?? "");
if (!/^\d{4}-\d{2}-\d{2}T/.test(at)) fail(`R807 capture has no ISO read time (at=${JSON.stringify(r807.at)})`);
const measuredOn = at.slice(0, 10);

/* Full addresses: R793 is the capture that names both Base payees; R241 gives the shared row's hosts. */
const base7d = Array.isArray(r793.base_7d) ? r793.base_7d : [];
const sharedPayee = base7d.find((row) => /shared/i.test(String(row.label ?? "")));
const ownPayee = base7d.find((row) => /moonbeam own/i.test(String(row.label ?? "")));
if (!sharedPayee?.address || !ownPayee?.address) {
  fail("R793's base_7d does not carry both the shared and the moonbeam-own Base payees");
}
if (!sharedPayee.address.toLowerCase().startsWith("0x480cd4")) fail(`R793 shared payee is ${sharedPayee.address}, not 0x480cd4`);
if (!ownPayee.address.toLowerCase().startsWith("0x3574")) fail(`R793 own payee is ${ownPayee.address}, not 0x3574`);
const r241Payee = (r241.payees ?? []).find(
  (payee) => String(payee.address ?? "").toLowerCase() === sharedPayee.address.toLowerCase(),
);
if (!r241Payee) fail(`R241 does not carry the shared payee ${sharedPayee.address}`);
if (!Array.isArray(r241Payee.hostnames) || r241Payee.hostnames.length < 2) {
  fail("R241's shared payee does not carry two hostnames");
}

const uniqueSellers = [...six.unique_sellers].map(Number).sort((a, b) => a - b);
const minSellers = uniqueSellers[0];
const maxSellers = uniqueSellers[uniqueSellers.length - 1];

const fmtCount = (value) => Number(value).toLocaleString("en-US");
const fmtUsd = (value) => {
  const abs = Math.abs(value);
  const digits = abs >= 1 ? 2 : 3;
  return `$${value.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;
};
const pct = (part, whole) => Math.round((part / whole) * 100);
const pct2 = (part, whole) => ((part / whole) * 100).toFixed(2);

const sixToSellersPct = pct(six.transfers_to_sellers, six.transfers_7d);
const sixToSellersPct2 = pct2(six.transfers_to_sellers, six.transfers_7d);
const fortySixToSellersPct = pct(fortySix.transfers_to_sellers, fortySix.transfers_7d);
const overlapShare = pct2(six.to_shared, six.transfers_7d);

const labels = {
  headline:
    `The overlap is not the shared payee's demand — the ${fmtCount(six.addresses.length)} senders paying both payees are ` +
    `multi-seller x402scan buyers (unique_sellers ${fmtCount(minSellers)}–${fmtCount(maxSellers)}), and only ` +
    `${fmtCount(six.to_shared)} of their ${fmtCount(six.transfers_7d)} transfers go to the shared address.`,
  six_buyers:
    `The ${fmtCount(six.addresses.length)} overlapping senders are all listed x402scan buyers and multi-seller buyers ` +
    `(unique_sellers ${uniqueSellers.map(fmtCount).join(", ")}). In 7 days they made ${fmtCount(six.transfers_7d)} ` +
    `Base USDC transfers to ${fmtCount(six.distinct_payees)} payees: ${fmtCount(six.to_shared)} to the shared 0x480cd4, ` +
    `${fmtCount(six.to_own)} to 0x3574, and ${fmtCount(six.transfers_to_sellers)} (${sixToSellersPct}%) to ` +
    `${fmtCount(six.x402scan_seller_payees)} x402scan seller payees.`,
  seller_rows:
    `x402scan seller rows are address-only — keyed by recipient address with no host/name field. ` +
    `0x480cd4 = ${fmtCount(sharedRow.tx_count)} tx · ${fmtCount(sharedRow.unique_buyers)} buyers · ${fmtUsd(sharedRow.total_amount_usd)}; ` +
    `0x3574 = ${fmtCount(ownRow.tx_count)} tx · ${fmtCount(ownRow.unique_buyers)} buyers · ${fmtUsd(ownRow.total_amount_usd)}. ` +
    `x402scan names neither moonbeam nor bitrefill for these rows.`,
  listed_buyers:
    `The ${fmtCount(listedBuyers)} listed buyers of the shared address made ${fmtCount(fortySix.transfers_7d)} ` +
    `transfers to ${fmtCount(fortySix.distinct_payees)} payees: ${fmtCount(fortySix.to_shared)} to the shared address and ` +
    `${fortySixToSellersPct}% (${fmtCount(fortySix.transfers_to_sellers)}) to ${fmtCount(fortySix.x402scan_seller_payees)} ` +
    `other x402scan seller rows.`,
  rule:
    `The overlap is not the shared payee's demand: ${fmtCount(six.to_shared)} of the ` +
    `${fmtCount(six.addresses.length)} buyers' ${fmtCount(six.transfers_7d)} transfers (about ${overlapShare}%) go to the ` +
    `shared address. The ${fmtCount(six.addresses.length)} are general multi-seller buyers, not moonbeam or bitrefill customers.`,
};

const sourceSha = createHash("sha256").update(readFileSync(R807_PATH)).digest("hex");

const record = {
  schema: "paystage-shared-payee-overlap/v1",
  row: 1949,
  subject: "R807",
  measured_on: measuredOn,
  captured_at: at,
  window:
    "7 days: Base blocks 70,162,727–73,186,731 = 2026-12-14T04:35:21Z–2026-12-21T04:35:21Z, Base USDC Transfer logs, topics[2] = payee",
  source: {
    file: "ops-run/docs/research/r807-overlap-senders-2026-12-24.json",
    note: "ops-run/docs/research/r807-overlap-senders-multi-seller-buyers.md",
    sha256: sourceSha,
    read_on: measuredOn,
    question: typeof r807.question === "string" ? r807.question : "",
    method:
      typeof r807.window === "string"
        ? `eth_getLogs on Base USDC transfers for both payees; joined to the x402scan buyer list and seller rows. ${r807.window}`
        : "eth_getLogs on Base USDC transfers for both payees; joined to the x402scan buyer list and seller rows.",
    address_source: "R793 base_7d (full addresses) and R241 payees (the shared row's host grouping)",
  },
  addresses: {
    shared: {
      short: "0x480cd4",
      address: sharedPayee.address,
      hosts: r241Payee.hostnames,
      host_grouping_source: "R241 payer overlap (our host sweep): next.moonbeam.network and api.bitrefill.com share this Base payee",
    },
    own: {
      short: "0x3574",
      address: ownPayee.address,
      hosts: ["next.moonbeam.network"],
      host_grouping_source: "R793: next.moonbeam.network's 402 challenge names 0x3574",
    },
  },
  overlap_six: {
    senders: six.addresses.length,
    all_listed_x402scan_buyers: six.all_listed_x402scan_buyers,
    unique_sellers: uniqueSellers,
    unique_sellers_min: minSellers,
    unique_sellers_max: maxSellers,
    addresses: six.addresses,
    transfers_7d: six.transfers_7d,
    distinct_payees: six.distinct_payees,
    to_shared: six.to_shared,
    to_own: six.to_own,
    x402scan_seller_payees: six.x402scan_seller_payees,
    transfers_to_sellers: six.transfers_to_sellers,
  },
  forty_six: {
    listed_buyers: listedBuyers,
    unique_sellers_distribution: fortySix.unique_sellers_distribution,
    transfers_7d: fortySix.transfers_7d,
    distinct_payees: fortySix.distinct_payees,
    to_shared: fortySix.to_shared,
    to_own: fortySix.to_own,
    x402scan_seller_payees: fortySix.x402scan_seller_payees,
    transfers_to_sellers: fortySix.transfers_to_sellers,
  },
  x402scan_seller_rows: {
    address_only: true,
    host_name_field: false,
    rows: [
      {
        short: "0x480cd4",
        address: sharedPayee.address,
        tx_count: sharedRow.tx_count,
        unique_buyers: sharedRow.unique_buyers,
        total_amount_usd: sharedRow.total_amount_usd,
      },
      {
        short: "0x3574",
        address: ownPayee.address,
        tx_count: ownRow.tx_count,
        unique_buyers: ownRow.unique_buyers,
        total_amount_usd: ownRow.total_amount_usd,
      },
    ],
    note:
      typeof sellerRows.note === "string"
        ? sellerRows.note
        : "x402scan seller rows are keyed by recipient address only — no host/name field in the API payload",
  },
  ratios: {
    six_to_seller_pct: sixToSellersPct,
    six_to_seller_pct_exact: sixToSellersPct2,
    forty_six_to_seller_pct: fortySixToSellersPct,
    overlap_to_shared_pct_of_six_transfers: overlapShare,
  },
  labels,
  limits: [
    "A sender is a wallet, not a buyer or a person; the x402scan join says a sender is listed as a buyer there, not that a transfer was x402.",
    "x402scan's seller row for 0x480cd4 in this capture is 24 tx / 10 buyers; the 46 listed buyers are the 7-day buyer list at the read date, not a separate cohort.",
    "The host grouping on the shared payee (next.moonbeam.network and api.bitrefill.com) is our host sweep (R241), not x402scan: x402scan's seller rows are address-only.",
  ],
};

const serialized = `${JSON.stringify(record, null, 2)}\n`;

if (CHECK_ONLY) {
  let committed;
  try {
    committed = readFileSync(OUT_PATH, "utf8");
  } catch (error) {
    console.error(`shared-payee-overlap: cannot read ${OUT_PATH}: ${error.message}`);
    process.exit(2);
  }
  if (committed !== serialized) fail(`${OUT_PATH} differs from the R807 mirror — re-run this script`);
  console.log(`shared-payee-overlap: ${OUT_PATH} matches R807 (read ${measuredOn})`);
  process.exit(0);
}

try {
  writeFileSync(OUT_PATH, serialized);
} catch (error) {
  console.error(`shared-payee-overlap: cannot write ${OUT_PATH}: ${error.message}`);
  process.exit(2);
}
console.log(
  `shared-payee-overlap: wrote ${OUT_PATH} — ${labels.headline} Source sha256 ${sourceSha.slice(0, 12)}…, read ${measuredOn}`,
);
