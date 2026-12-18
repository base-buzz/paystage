#!/usr/bin/env node
/**
 * Build the payee-de-duplicated price distribution beside the host-listing one (#1116 / R323).
 *
 * Reads the committed provider record (`provider-resources.generated.json`) and the committed copy of the
 * 2026-12-13 observatory capture (`provider-payee-figures.volume.json`), and writes
 * `provider-payee-groups.generated.json`. Nothing is typed here and nothing is fetched at check time.
 *
 *   node scripts/gen-provider-payee-groups.mjs                                # write from the committed capture
 *   node scripts/gen-provider-payee-groups.mjs --check                        # exit 1 when out of step
 *   node scripts/gen-provider-payee-groups.mjs --refresh-source <snapshot.gz> # re-extract the capture, then write
 *
 * Exit 0 written/in step · 1 out of step or invalid · 2 input unreadable.
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";
import { deriveProviderPayeeGroups, PAYEE_FIGURES_SCHEMA } from "./lib/provider-payee-groups.mjs";
import { readProvenSnapshot } from "./lib/snapshot-proof.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const PROVIDERS = join(ROOT, "apps/console/src/lib/provider-resources.generated.json");
const CAPTURE = join(ROOT, "apps/console/src/lib/provider-payee-figures.volume.json");
const OUT = join(ROOT, "apps/console/src/lib/provider-payee-groups.generated.json");
const CHECK = process.argv.includes("--check");
const refreshIndex = process.argv.indexOf("--refresh-source");
const SNAPSHOT = refreshIndex >= 0 ? process.argv[refreshIndex + 1] : null;

const fail = (code, message) => {
  console.error(message);
  process.exit(code);
};

if (!existsSync(PROVIDERS)) fail(2, `provider-payee-groups: no provider record at ${PROVIDERS}`);
let providerRecord;
try {
  providerRecord = readProvenSnapshot(PROVIDERS);
} catch (error) {
  fail(2, `provider-payee-groups: unreadable provider record — ${error instanceof Error ? error.message : String(error)}`);
}

/** Extract the fields the grouping needs from one dated observatory snapshot. */
function buildCapture(snapshotPath) {
  if (!snapshotPath || !existsSync(snapshotPath)) fail(2, `provider-payee-groups: snapshot is missing at ${snapshotPath}`);
  const bytes = readFileSync(snapshotPath);
  let snapshot;
  try {
    snapshot = JSON.parse(gunzipSync(bytes).toString("utf8"));
  } catch (error) {
    fail(2, `provider-payee-groups: snapshot is unreadable — ${error instanceof Error ? error.message : String(error)}`);
  }
  if (!Array.isArray(snapshot)) fail(2, "provider-payee-groups: snapshot is not an array of provider rows");
  const byHost = new Map();
  for (const row of snapshot) {
    if (!row || typeof row.host !== "string") continue;
    const host = row.host.trim().toLowerCase();
    if (!byHost.has(host)) byHost.set(host, row);
  }
  const at = /^(\d{4}-\d{2}-\d{2})/.exec(basename(snapshotPath))?.[1] ?? null;
  if (!at) fail(2, `provider-payee-groups: snapshot filename carries no capture date: ${snapshotPath}`);
  const rows = [];
  const missingHosts = [];
  for (const provider of providerRecord.providers) {
    const host = String(provider.host).trim().toLowerCase();
    const observed = byHost.get(host);
    if (!observed) {
      missingHosts.push(provider.host);
      continue;
    }
    rows.push({
      host: provider.host,
      payers7d: Number(observed.payers7d),
      income7dUsd: Number(observed.income7dUsd),
      transfers7d: Number(observed.transfers7d),
      payoutAddressShared: observed.payoutAddressShared === true,
    });
  }
  rows.sort((a, b) => a.host.localeCompare(b.host));
  missingHosts.sort((a, b) => a.localeCompare(b));
  return {
    schema: PAYEE_FIGURES_SCHEMA,
    capture: {
      at,
      source: "https://logicnodes.io/v1/observatory/providers",
      file: `docs/state/market-snapshots/${basename(snapshotPath)}`,
      sha256: createHash("sha256").update(bytes).digest("hex"),
      rows: snapshot.length,
      matchedHosts: rows.length,
      missingHosts: missingHosts.length,
      note: "Per-provider 7-day payers7d, income7dUsd and transfers7d for the provider hosts present in this dated capture; the provider hosts absent from it are named in missingHosts and kept as singleton groups, never dropped.",
    },
    note: "The observatory capture is a dated third-party measurement, copied here so the identical-figures payee grouping re-derives offline. It is not an address census: the capture carries payoutAddressShared as a boolean and no payout address.",
    rows,
    missingHosts,
  };
}

function renderCapture(capture) {
  const header = {
    schema: capture.schema,
    capture: capture.capture,
    note: capture.note,
  };
  const lines = ["{"];
  for (const [key, value] of Object.entries(header)) {
    lines.push(`  ${JSON.stringify(key)}: ${JSON.stringify(value)},`);
  }
  lines.push('  "rows": [');
  capture.rows.forEach((row, index) => {
    lines.push(`    ${JSON.stringify(row)}${index === capture.rows.length - 1 ? "" : ","}`);
  });
  lines.push("  ],");
  lines.push(`  "missingHosts": ${JSON.stringify(capture.missingHosts)}`);
  lines.push("}");
  return `${lines.join("\n")}\n`;
}

if (refreshIndex >= 0) {
  const capture = buildCapture(SNAPSHOT);
  writeFileSync(CAPTURE, renderCapture(capture));
  console.log(`provider-payee-groups: wrote ${CAPTURE} — ${capture.capture.matchedHosts} matched, ${capture.capture.missingHosts} missing`);
}

if (!existsSync(CAPTURE)) fail(2, `provider-payee-groups: no figures capture at ${CAPTURE} — run with --refresh-source <snapshot.gz>`);
let figuresCapture;
try {
  figuresCapture = JSON.parse(readFileSync(CAPTURE, "utf8"));
} catch (error) {
  fail(2, `provider-payee-groups: unreadable figures capture — ${error instanceof Error ? error.message : String(error)}`);
}

let derived;
try {
  derived = deriveProviderPayeeGroups(providerRecord, figuresCapture);
} catch (error) {
  fail(1, `provider-payee-groups: ${error instanceof Error ? error.message : String(error)}`);
}
const text = `${JSON.stringify(derived, null, 2)}\n`;

if (CHECK) {
  if (!existsSync(OUT)) fail(1, `provider-payee-groups: ${OUT} is missing — run node scripts/gen-provider-payee-groups.mjs`);
  if (readFileSync(OUT, "utf8") !== text) {
    fail(1, "provider-payee-groups: the committed record is out of step with its sources — run node scripts/gen-provider-payee-groups.mjs");
  }
  console.log(
    `provider-payee-groups: in step — host listings ${derived.hostListings.population} (p50 $${derived.hostListings.p50Usd}, p90 $${derived.hostListings.p90Usd}, p95 $${derived.hostListings.p95Usd}); payee groups ${derived.payeeGroups.population} (p50 $${derived.payeeGroups.p50Usd}, p90 $${derived.payeeGroups.p90Usd}, p95 $${derived.payeeGroups.p95Usd})`,
  );
} else {
  writeFileSync(OUT, text);
  console.log(
    `provider-payee-groups: wrote ${OUT} — host listings ${derived.hostListings.population}, payee groups ${derived.payeeGroups.population}`,
  );
}
