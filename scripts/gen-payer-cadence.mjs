#!/usr/bin/env node
/**
 * Generate the payer-cadence artifact from R756's hourly-fleet log summary (#1823).
 *
 *   node scripts/gen-payer-cadence.mjs \
 *     --logs /work/.wt/ops-run/artefacts/r756/logs.json \
 *     --cohort apps/console/src/lib/payee-cohorts.generated.json \
 *     --out apps/console/src/lib/payer-cadence.generated.json
 *
 * R756 fetched all Base USDC transfers from the 266 uniform multi-seller senders of R744 over
 * the same verified 7-day window as the payee-cohort artifact (blocks 70,103,067–73,127,067,
 * 2026-12-14T01:16:29Z → 2026-12-21T01:16:29Z). A sender is on the hourly grid when more than
 * 80% of the gaps between its distinct transfer blocks are within 60 blocks of a multiple of
 * 18,000 (one hour). This script classifies every sender, counts calls (distinct sender/payee
 * tx hashes; one USDC Transfer to a payee) per payee, and writes the dated artifact.
 *
 * No network: the logs and cohort are committed dated inputs. Exit 0 wrote the artifact ·
 * 2 an input is missing or unreadable.
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const argv = process.argv.slice(2);
const flag = (name, dflt = null) => {
  const i = argv.indexOf(`--${name}`);
  return i > -1 && argv[i + 1] !== undefined && !argv[i + 1].startsWith("--") ? argv[i + 1] : dflt;
};
const LOGS = resolve(flag("logs", "artefacts/r756/logs.json"));
const COHORT = resolve(flag("cohort", "apps/console/src/lib/payee-cohorts.generated.json"));
const OUT = resolve(flag("out", "apps/console/src/lib/payer-cadence.generated.json"));

const HOURLY_BLOCKS = 18000;
const GRID_TOLERANCE_BLOCKS = 60;
const GRID_THRESHOLD = 0.8;
const MIN_FLEET_PAYERS = 2;
const MIN_FLEET_CALLS = 10;

for (const [label, path] of [["R756 logs", LOGS], ["payee cohort", COHORT]]) {
  if (!existsSync(path)) {
    console.error(`gen-payer-cadence: no ${label} at ${path} (pass --logs / --cohort)`);
    process.exit(2);
  }
}

let logData;
let cohort;
try {
  logData = JSON.parse(readFileSync(LOGS, "utf8"));
  cohort = JSON.parse(readFileSync(COHORT, "utf8"));
} catch (error) {
  console.error(`gen-payer-cadence: cannot parse an input — ${error instanceof Error ? error.message : String(error)}`);
  process.exit(2);
}

const rows = Array.isArray(logData.rows) ? logData.rows : [];
if (rows.length === 0) {
  console.error("gen-payer-cadence: the log has no transfer rows");
  process.exit(2);
}

const bySender = new Map();
for (const row of rows) {
  const sender = String(row.from ?? "").toLowerCase();
  const payee = String(row.to ?? "").toLowerCase();
  if (!/^0x[0-9a-f]{40}$/.test(sender) || !/^0x[0-9a-f]{40}$/.test(payee)) continue;
  if (!bySender.has(sender)) bySender.set(sender, []);
  bySender.get(sender).push({
    blockNumber: Number(row.blockNumber),
    txHash: String(row.txHash ?? "").toLowerCase(),
    payee,
    value: Number(row.value),
  });
}

function gridFraction(transfers) {
  const blocks = [...new Set(transfers.map((t) => t.blockNumber))].sort((a, b) => a - b);
  const gaps = blocks.slice(1).map((block, index) => block - blocks[index]);
  if (gaps.length === 0) return 0;
  const near = gaps.filter((gap) => Math.abs(gap - Math.round(gap / HOURLY_BLOCKS) * HOURLY_BLOCKS) <= GRID_TOLERANCE_BLOCKS).length;
  return near / gaps.length;
}

const payeeOrder = (cohort.payees ?? []).map((row) => String(row.payee).toLowerCase());
const payeeSet = new Set(payeeOrder);

const perPayee = new Map();
for (const payee of payeeOrder) {
  perPayee.set(payee, {
    payee,
    scheduledPayers: new Set(),
    burstyPayers: new Set(),
    scheduledTx: new Set(),
    burstyTx: new Set(),
    scheduledValues: new Set(),
  });
}

const walletRows = [];
let scheduledSenders = 0;
let burstySenders = 0;
let scheduledTransfers = 0;
let burstyTransfers = 0;
let scheduledMicros = 0;
let burstyMicros = 0;
let scheduledCallsToCohort = 0;
let burstyCallsToCohort = 0;

for (const [sender, transfers] of [...bySender.entries()].sort(([a], [b]) => a.localeCompare(b))) {
  const fractional = gridFraction(transfers);
  const onGrid = fractional > GRID_THRESHOLD;
  const cls = onGrid ? "scheduled" : "bursty";
  if (onGrid) {
    scheduledSenders += 1;
    scheduledTransfers += transfers.length;
    scheduledMicros += transfers.reduce((sum, t) => sum + t.value, 0);
  } else {
    burstySenders += 1;
    burstyTransfers += transfers.length;
    burstyMicros += transfers.reduce((sum, t) => sum + t.value, 0);
  }
  const payees = new Set(transfers.map((t) => t.payee));
  walletRows.push({ address: sender, cadenceClass: cls, transfers: transfers.length, payees: payees.size, gridFraction: Number(fractional.toFixed(4)) });

  for (const transfer of transfers) {
    const target = perPayee.get(transfer.payee);
    if (!target) continue;
    const txKey = `${sender}:${transfer.txHash}`;
    if (onGrid) {
      target.scheduledPayers.add(sender);
      if (!target.scheduledTx.has(txKey)) {
        target.scheduledTx.add(txKey);
        scheduledCallsToCohort += 1;
      }
      target.scheduledValues.add(transfer.value);
    } else {
      target.burstyPayers.add(sender);
      if (!target.burstyTx.has(txKey)) {
        target.burstyTx.add(txKey);
        burstyCallsToCohort += 1;
      }
    }
  }
}

function classifyPayee(row) {
  const scheduledPayers = row.scheduledPayers.size;
  const scheduledCalls = row.scheduledTx.size;
  const burstyPayers = row.burstyPayers.size;
  const burstyCalls = row.burstyTx.size;
  if (scheduledPayers === 0 && burstyPayers === 0) return "not-measured";
  if (scheduledPayers >= MIN_FLEET_PAYERS && scheduledCalls >= MIN_FLEET_CALLS && scheduledCalls > burstyCalls) return "scheduled-fleet";
  if (scheduledCalls >= burstyCalls && scheduledCalls > 0) return "scheduled";
  return "bursty";
}

const payees = payeeOrder.map((payee) => {
  const row = perPayee.get(payee);
  const scheduledCalls = row.scheduledTx.size;
  const burstyCalls = row.burstyTx.size;
  const values = [...row.scheduledValues].sort((a, b) => a - b);
  return {
    payee,
    cadenceClass: classifyPayee(row),
    scheduledPayers: row.scheduledPayers.size,
    scheduledCalls,
    burstyPayers: row.burstyPayers.size,
    burstyCalls,
    scheduledSinglePriceUsd: scheduledCalls > 0 && values.length === 1 ? values[0] / 1_000_000 : null,
  };
});

const countClass = (cls) => payees.filter((row) => row.cadenceClass === cls).length;
const artifact = {
  schema: "payer-cadence/v1",
  row: 1823,
  measuredAt: logData.at ?? "2026-12-21T02:59:36.843Z",
  window: {
    label: cohort.window?.label ?? "7 days",
    days: cohort.window?.days ?? 7,
    fromIso: cohort.window?.fromIso,
    toIso: cohort.window?.toIso,
    fromBlock: cohort.window?.fromBlock,
    toBlock: cohort.window?.toBlock,
    blocks: cohort.window?.blocks,
    chain: cohort.window?.chain ?? "base",
    asset: cohort.window?.asset ?? "USDC",
  },
  source: {
    research: "R756 (2026-12-21) — the uniform multi-seller wallets are an hourly fleet",
    logs: "artefacts/r756/logs.json",
    summary: "artefacts/r756/summary.json",
    senders: bySender.size,
    transfers: rows.length,
    logsSha256: createHash("sha256").update(readFileSync(LOGS)).digest("hex"),
  },
  definitions: {
    hourlyInterval: `18,000 Base blocks = 1 hour (170 measured block-timestamp pairs 18,000 blocks apart differed by exactly 3,600 s).`,
    hourlyGrid: `A sender is on the hourly grid when at least ${Math.round(GRID_THRESHOLD * 100)}% of the gaps between its distinct transfer blocks are within ${GRID_TOLERANCE_BLOCKS} blocks of a multiple of ${HOURLY_BLOCKS} (1 hour).`,
    scheduled: "scheduled — a payer wallet on the hourly grid: calls repeat on a fixed ~1-hour interval rather than following demand.",
    bursty: "bursty — a payer wallet in the same 266-sender read whose gaps between calls do not follow the hourly grid (bursts separated by silence).",
    scheduledFleet: "scheduled fleet — a payee whose cadence read shows 2+ scheduled payer wallets, 10+ scheduled calls and more scheduled calls than bursty calls: a machine cadence with a fixed hourly interval, equal per-payee counts and one price per payee.",
    call: "A call is one USDC Transfer to the payee (one sender/payee transaction). It is counted as calls, not as independent customers: a wallet is an address, not a buyer or a person, and a timer-driven call is not an independent decision.",
    notMeasured: "not-measured — no sender in the 266-sender cadence read paid this payee in the window; this is not zero demand and not zero payers.",
    onePricePerPayee: "Where scheduledSinglePriceUsd is set, every scheduled transfer to that payee in the read carried the same USDC amount.",
    scope: "The cadence read covers the 266 uniform multi-seller senders fetched by R756 (from R744's 59-payee, 260-organic-seller cohort), not every payer of every seller. Payers outside that read are not classified here.",
  },
  summary: {
    sendersRead: bySender.size,
    scheduledSenders,
    scheduledTransfers,
    scheduledUsd: Number((scheduledMicros / 1_000_000).toFixed(2)),
    burstySenders,
    burstyTransfers,
    burstyUsd: Number((burstyMicros / 1_000_000).toFixed(2)),
    scheduledCallsToCohort,
    burstyCallsToCohort,
    payeesInCohort: payees.length,
    payeesScheduledFleet: countClass("scheduled-fleet"),
    payeesScheduled: countClass("scheduled"),
    payeesBursty: countClass("bursty"),
    payeesNotMeasured: countClass("not-measured"),
    hourlyBlocks: HOURLY_BLOCKS,
    gridToleranceBlocks: GRID_TOLERANCE_BLOCKS,
    gridThreshold: GRID_THRESHOLD,
  },
  payees,
  wallets: walletRows,
};

writeFileSync(OUT, JSON.stringify(artifact, null, 2) + "\n");
console.log(JSON.stringify({ out: OUT, payees: payees.length, ...artifact.summary }, null, 2));
