#!/usr/bin/env node
/**
 * Build the committed non-fleet-buyer capture for row #1851 (R810, measured 2026-12-21).
 *
 * R810's own capture (`r810-non-fleet-buyers-payees-2026-12-21.json`) records the class and the
 * figures, but only the top 15 payees — it never wrote the 50 unmapped addresses down. This script
 * re-derives the class from the same two inputs R810 used (the R756 logs and the 2026-12-20 host
 * sweep), refuses to write a capture whose counts disagree with R810's, and records the 50
 * unmapped addresses so the console can surface them.
 *
 *   node bin/market-non-fleet-buyers.mjs \
 *     --r810  <ops-run>/docs/research/r810-non-fleet-buyers-payees-2026-12-21.json \
 *     --logs  <ops-run>/artefacts/r756/logs.json \
 *     --sweep <ops-run>/docs/state/host-sweep-2026-12-20.json \
 *     --r805  <ops-run>/docs/research/r805-the-71-non-both-senders-2026-12-21.json \
 *     --r805-note <ops-run>/docs/research/r805-the-71-non-both-senders-are-not-a-second-fleet.md \
 *     --out apps/console/src/lib/market-non-fleet-buyers.generated.json
 *
 *   node bin/market-non-fleet-buyers.mjs ... --check   # exit 1 if the committed file differs
 *
 * Exit 0 wrote/verified · 1 a count disagrees with R810 or the file drifted · 2 an input is unreadable.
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
    console.error(`market-non-fleet-buyers: ${flag} <path> is required`);
    process.exit(2);
  }
  return value;
};

const R810_PATH = need("--r810");
const LOGS_PATH = need("--logs");
const SWEEP_PATH = need("--sweep");
const R805_PATH = need("--r805");
const R805_NOTE_PATH = need("--r805-note");
const OUT_PATH = args.get("--out") ?? "apps/console/src/lib/market-non-fleet-buyers.generated.json";
const DERIVED_ON = typeof args.get("--derived-on") === "string" ? args.get("--derived-on") : new Date().toISOString().slice(0, 10);

const readJson = (path, label) => {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    console.error(`market-non-fleet-buyers: cannot read ${label} at ${path}: ${error.message}`);
    process.exit(2);
  }
};
const readText = (path, label) => {
  try {
    return readFileSync(path, "utf8");
  } catch (error) {
    console.error(`market-non-fleet-buyers: cannot read ${label} at ${path}: ${error.message}`);
    process.exit(2);
  }
};
const sha256 = (path) => createHash("sha256").update(readFileSync(path)).digest("hex");
const lower = (value) => String(value).toLowerCase();

const r810 = readJson(R810_PATH, "the R810 capture");
const logs = readJson(LOGS_PATH, "the R756 logs");
const sweep = readJson(SWEEP_PATH, "the 2026-12-20 host sweep");
const r805 = readJson(R805_PATH, "the R805 capture");
const r805Note = readText(R805_NOTE_PATH, "the R805 research note");

/** The two fleet payees the R805/R810 class is defined against (ax1.vc / clashofcoins.com). */
const FLEET_PAYEES = {
  ax1: "0x7284d41b5b852f2bd4c99bdf95043d84452d299c",
  clashofcoins: "0x8b29dabd6fbb5a09dacbc7978eaed66a8540721d",
};

const payeesBySender = new Map();
const transferRowsBySender = new Map();
const senderPayeeLinks = new Map();
for (const row of logs.rows) {
  const sender = lower(row.from);
  const payee = lower(row.to);
  if (!payeesBySender.has(sender)) payeesBySender.set(sender, new Set());
  payeesBySender.get(sender).add(payee);
  transferRowsBySender.set(sender, (transferRowsBySender.get(sender) ?? 0) + 1);
  const key = `${sender}:${payee}`;
  senderPayeeLinks.set(key, (senderPayeeLinks.get(key) ?? 0) + 1);
}

const neither = [...payeesBySender.keys()]
  .filter((sender) => {
    const payees = payeesBySender.get(sender);
    return !payees.has(FLEET_PAYEES.ax1) && !payees.has(FLEET_PAYEES.clashofcoins);
  })
  .sort();

const allPayees = new Set();
const payeeSenderCount = new Map();
let neitherTransferRows = 0;
let senderPayeeLinkCount = 0;
for (const sender of neither) {
  neitherTransferRows += transferRowsBySender.get(sender) ?? 0;
  for (const payee of payeesBySender.get(sender)) {
    allPayees.add(payee);
    payeeSenderCount.set(payee, (payeeSenderCount.get(payee) ?? 0) + 1);
    senderPayeeLinkCount += 1;
  }
}
const payeesPerSender = neither.map((sender) => payeesBySender.get(sender).size).sort((a, b) => a - b);
const medianPayees = (payeesPerSender[Math.floor((payeesPerSender.length - 1) / 2)] + payeesPerSender[Math.floor(payeesPerSender.length / 2)]) / 2;
const onePayeeSenders = payeesPerSender.filter((count) => count === 1).length;

/** payee → hosts from the sweep's payTo and accepts[].payTo (case-normalised). */
const hostsByPayee = new Map();
for (const row of sweep.rows) {
  const hosts = new Set();
  if (typeof row.host === "string" && row.host.length > 0) hosts.add(row.host);
  const pays = new Set();
  if (typeof row.payTo === "string" && row.payTo.length > 0) pays.add(lower(row.payTo));
  for (const accept of row.accepts ?? []) {
    if (typeof accept?.payTo === "string" && accept.payTo.length > 0) pays.add(lower(accept.payTo));
  }
  for (const payee of pays) {
    const set = hostsByPayee.get(payee) ?? new Set();
    for (const host of hosts) set.add(host);
    hostsByPayee.set(payee, set);
  }
}

const mappedPayees = [...allPayees].filter((payee) => hostsByPayee.has(payee));
const unmappedPayees = [...allPayees].filter((payee) => !hostsByPayee.has(payee)).sort();
const hosts = new Set();
for (const payee of mappedPayees) for (const host of hostsByPayee.get(payee)) hosts.add(host);

const recomputed = {
  senders: neither.length,
  distinct_payees: allPayees.size,
  sender_payee_links: senderPayeeLinkCount,
  median_payees_per_sender: medianPayees,
  senders_with_one_payee: onePayeeSenders,
  payees_in_sweep_map: mappedPayees.length,
  unmapped_payees: unmappedPayees.length,
  hosts: hosts.size,
  r756_sender_count: payeesBySender.size,
  neither_transfer_log_rows: neitherTransferRows,
};

/** The capture's counts are the authority: re-derivation must agree, or this refuses to write. */
const expected = {
  senders: r810.senders,
  distinct_payees: r810.distinct_payees,
  median_payees_per_sender: r810.median_payees_per_sender,
  senders_with_one_payee: r810.senders_with_one_payee,
  payees_in_sweep_map: r810.payees_in_sweep_map,
  hosts: r810.hosts,
};
const mismatches = [];
for (const [field, value] of Object.entries(expected)) {
  if (recomputed[field] !== value) mismatches.push(`${field}: recomputed ${recomputed[field]} vs R810 ${value}`);
}

/**
 * R810's `transfers` is the number of distinct sender→payee links, not the number of log rows:
 * 615 links against 895 transfer rows for the same 68 senders, and the top payee's 23 is 23
 * distinct senders (24 rows). The unit is stated in the capture so a reader does not add it to
 * a raw transfer count.
 */
if (recomputed.sender_payee_links !== r810.transfers) {
  mismatches.push(`sender→payee links: recomputed ${recomputed.sender_payee_links} vs R810 transfers ${r810.transfers}`);
}
if (mismatches.length > 0) {
  console.error("market-non-fleet-buyers: the re-derivation disagrees with the R810 capture — refusing to write");
  for (const mismatch of mismatches.slice(0, 12)) console.error(`  - ${mismatch}`);
  process.exit(1);
}

const topPayees = r810.top_payees.map((entry) => {
  const payee = lower(entry.payee);
  if (!allPayees.has(payee)) {
    console.error(`market-non-fleet-buyers: R810 top payee ${payee} is not in the re-derived payee set`);
    process.exit(1);
  }
  const count = payeeSenderCount.get(payee);
  if (count !== entry.transfers) {
    console.error(`market-non-fleet-buyers: top payee ${payee} has ${count} distinct senders, R810 says ${entry.transfers}`);
    process.exit(1);
  }
  return { payee, transfers: entry.transfers, hosts: entry.hosts };
});

/** R805's split of the same 266 senders, and the fleet count its note states. */
const fleetMatch = /The fleet is (\d+)\s*·\s*pair-payers (\d+)\s*·\s*the rest (\d+)/.exec(r805Note);
if (!fleetMatch) {
  console.error("market-non-fleet-buyers: could not read 'The fleet is N · pair-payers N · the rest N' from the R805 note");
  process.exit(1);
}
const fleetHourly = Number(fleetMatch[1]);
const pairPayers = Number(fleetMatch[2]);
const rest = Number(fleetMatch[3]);
if (pairPayers !== r805.both_fleet_payees || rest !== r805.rest) {
  console.error("market-non-fleet-buyers: R805 note split disagrees with the R805 JSON");
  process.exit(1);
}

const output = {
  schema: "paystage-non-fleet-buyers/v1",
  row: 1851,
  subject: "R810",
  measured_on: r810.at.slice(0, 10),
  captured_at: r810.at,
  /* #1118: the R810 source calls two different things `transfers`, and neither is a windowed transfer count. */
  windowless: {
    "figures.transfers":
      "#1118: R810's `transfers` counts distinct sender→payee links across the R756 capture, not transfers in a named window; `units.transfers` states the unit (615 links vs 895 log rows).",
    "top_payees[].transfers":
      "#1118: R810's per-payee `transfers` is the distinct senders from the 68 that paid that payee, not transfer log rows in a time window; `units.transfers` states this.",
    "units.transfers":
      "#1118: this key is a prose note defining the unit of the `transfers` fields, not a count; it has no window to name.",
  },
  source: {
    subject: "R810",
    file: "ops-run/docs/research/r810-non-fleet-buyers-payees-2026-12-21.json",
    sha256: sha256(R810_PATH),
    note: "ops-run/docs/research/r810-the-68-non-fleet-senders-are-general-buyers-of-many-sellers-328-distinct-payees-over-615-transfers-median-7-payees-per-sender-none-pays-one-278-of-328-payees-map-to-1129-hosts-top-payees-are-named-sellers-kadec0-teppi-blockrun-exa-bitrefill.md",
    question: r810.question,
    method:
      "68 senders from the R756 logs that pay neither fleet payee (ax1.vc, clashofcoins.com), their payees counted, and each payee mapped to hosts through the 2026-12-20 host sweep's payTo / accepts[].payTo.",
    inputs: [
      {
        file: "ops-run/artefacts/r756/logs.json",
        at: logs.at,
        block_range: [logs.fromBlock, logs.toBlock],
        sha256: sha256(LOGS_PATH),
      },
      {
        file: "ops-run/docs/state/host-sweep-2026-12-20.json",
        at: sweep.at,
        sha256: sha256(SWEEP_PATH),
      },
    ],
  },
  class: {
    id: "multi-seller-buyer",
    label: "multi-seller buyers",
    definition:
      "A multi-seller buyer is a sender whose payees are many distinct sellers, not one pair. This class is the 68 senders in the R756 capture that pay neither fleet payee.",
    not_fleet:
      "Not a fleet: the fleet is the hourly pair-payer class — senders that pay both fleet payees (ax1.vc and clashofcoins.com) on the hourly grid. The R805 note counts the fleet at 192 wallets; these 68 pay neither fleet payee.",
    not_one_off:
      "Not one-off: a one-off buyer pays exactly one payee. None of the 68 does — median 7 payees per sender — so they are not a collection of one-off buyers.",
  },
  figures: {
    senders: r810.senders,
    distinct_payees: r810.distinct_payees,
    transfers: r810.transfers,
    median_payees_per_sender: r810.median_payees_per_sender,
    senders_with_one_payee: r810.senders_with_one_payee,
    payees_in_sweep_map: r810.payees_in_sweep_map,
    unmapped_payees: unmappedPayees.length,
    hosts: r810.hosts,
  },
  units: {
    transfers:
      "R810's `transfers` field is distinct sender→payee links (615), not transfer log rows (the same 68 senders have 895 rows in the R756 logs). The top-payee `transfers` values are distinct senders paying that payee.",
    hosts: "distinct hosts behind the 278 payees in the sweep's payee → host map; the 50 unmapped payees contribute no hosts.",
  },
  top_payees: topPayees,
  unmapped: {
    count: unmappedPayees.length,
    definition:
      "Unmapped means a payee in the 68 senders' payee set (the R756 payer capture) that is not in the 2026-12-20 host sweep's payee → host map (the sweep's payTo and accepts[].payTo). These are payees the sweep could not join to an operator or host — unlabelled sellers or non-x402 addresses. They are a gap in the host join, not a separate market.",
    payees: unmappedPayees,
    list_derived_on: DERIVED_ON,
    list_derivation:
      "The R810 capture records the count (50) and not the addresses. The 50 addresses were re-derived from the same R756 logs and 2026-12-20 sweep using R810's predicate (68 neither-payee senders, payees mapped by payTo/accepts[].payTo); the re-derivation matches every count in the R810 capture (68 / 328 / 278 / 1,129 / median 7 / 0 one-payee).",
  },
  fleet_context: {
    subject: "R805",
    file: "ops-run/docs/research/r805-the-71-non-both-senders-2026-12-21.json",
    sha256: sha256(R805_PATH),
    captured_at: r805.at,
    senders: r805.senders,
    both_fleet_payees: r805.both_fleet_payees,
    fleet_hourly: fleetHourly,
    irregular_pair_payers: pairPayers - fleetHourly,
    rest: r805.rest,
    rest_breakdown: Object.fromEntries(
      Object.entries(r805.rest_breakdown).map(([key, value]) => [key === "transfers" ? "transfers7d" : key, value]),
    ),
    note: "The fleet is 192 · pair-payers 195 · the rest 71 (R805 note); the 3 non-grid both-payers are the irregular pair-payers.",
  },
  derivation: {
    r756_sender_count: recomputed.r756_sender_count,
    r756_transfer_log_rows: logs.rows.length,
    block_range: [logs.fromBlock, logs.toBlock],
    fleet_payees: FLEET_PAYEES,
    neither_transfer_log_rows: recomputed.neither_transfer_log_rows,
    sender_payee_links: recomputed.sender_payee_links,
    mapped_payees: recomputed.payees_in_sweep_map,
    unmapped_payees: recomputed.unmapped_payees,
    hosts: recomputed.hosts,
  },
};

const serialized = `${JSON.stringify(output, null, 2)}\n`;
if (args.get("--check")) {
  let existing = "";
  try {
    existing = readFileSync(OUT_PATH, "utf8");
  } catch {
    console.error(`market-non-fleet-buyers: ${OUT_PATH} is missing`);
    process.exit(1);
  }
  if (existing !== serialized) {
    console.error(`market-non-fleet-buyers: ${OUT_PATH} differs from the re-derivation`);
    process.exit(1);
  }
  console.log(
    `market-non-fleet-buyers: ${OUT_PATH} matches the R810 capture — ${output.figures.senders} senders, ${output.figures.distinct_payees} payees, ${output.figures.hosts} hosts, ${output.figures.unmapped_payees} unmapped payees`,
  );
  process.exit(0);
}

writeFileSync(OUT_PATH, serialized);
console.log(
  `market-non-fleet-buyers: wrote ${OUT_PATH} — ${output.figures.senders} senders, ${output.figures.distinct_payees} payees, ${output.figures.transfers} sender→payee links, ${output.figures.hosts} hosts, ${output.figures.unmapped_payees} unmapped payees`,
);
