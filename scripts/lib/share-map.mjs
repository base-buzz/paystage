/**
 * #1837 / R796 — the payee map a published x402 share is measured under, derived from the newest
 * host sweep instead of a fixture.
 *
 * The map the share used on 2026-12-16 was the 2026-12-02 watched-payTo fixture (805 addresses)
 * plus the 402board directory. The 2026-12-19 daily sweep alone names 2,808 distinct Base-EVM
 * payees, so a share published on the old fixture is a share of a market that has moved on: R796
 * measured 8.99% on a 3,523-payee union against 4.07% on 826 in the same hour class.
 *
 * This module derives the map from the newest `docs/state/host-sweep-<date>.json`:
 *
 *   - every `payTo` and `acceptPayees[]` on a status-402 row, lower-cased, is a candidate;
 *   - the zero address is excluded (it is a burn address, not a seller);
 *   - only Base-EVM addresses can match Base Transfer logs; non-EVM strings are counted, not kept;
 *   - the committed watched-payTo fixture is unioned in, so a payee the newest sweep dropped but a
 *     recent share saw is not silently unmapped (it is reported as `retainedNotInSweep`).
 *
 * Freshness is a guard, not a comment: a map whose sweep is older than the newest daily sweep is
 * not publishable, and `bin/x402-share.mjs` refuses to measure on one.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { createHash } from "node:crypto";

export const SHARE_MAP_SCHEMA = "paystage-share-map/v1";
export const DAILY_SWEEP_RE = /^host-sweep-\d{4}-\d{2}-\d{2}\.json$/;
export const ZERO_ADDRESS = "0x0000000000000000000000000000000000000000";
export const BASE_NETWORKS = new Set(["base", "eip155:8453"]);
export const EVM_ADDRESS_RE = /^0x[0-9a-f]{40}$/i;

export function sha256(text) {
  return createHash("sha256").update(text).digest("hex");
}

/** Every dated daily sweep in `dir`, newest first by the `at` it carries. */
export function readDailySweeps(repoRoot, dir = "docs/state") {
  const base = resolve(repoRoot, dir);
  if (!existsSync(base)) return [];
  const sweeps = [];
  for (const name of readdirSync(base)) {
    if (!DAILY_SWEEP_RE.test(name)) continue;
    const path = join(base, name);
    try {
      const text = readFileSync(path, "utf8");
      const data = JSON.parse(text);
      if (!Array.isArray(data?.rows) || !Number.isFinite(Date.parse(data?.at))) continue;
      sweeps.push({ file: `${dir}/${name}`, at: data.at, rows: data.rows.length, data, text, sha256: sha256(text) });
    } catch {
      continue;
    }
  }
  sweeps.sort((a, b) => Date.parse(b.at) - Date.parse(a.at) || b.file.localeCompare(a.file));
  return sweeps;
}

/** The newest scheduled daily sweep, or null when none is committed. */
export function findNewestDailySweep(repoRoot, dir = "docs/state") {
  return readDailySweeps(repoRoot, dir)[0] ?? null;
}

/** A sweep row's payees: the challenge's `payTo` and every `acceptPayees[]` value. */
function rowPayees(row) {
  const values = [];
  if (typeof row?.payTo === "string" && row.payTo.trim() !== "") values.push(row.payTo.trim());
  for (const payee of Array.isArray(row?.acceptPayees) ? row.acceptPayees : []) {
    if (typeof payee === "string" && payee.trim() !== "") values.push(payee.trim());
  }
  return values;
}

/**
 * Derive the map from one sweep and the committed watched-payTo fixture. Pure over the two inputs;
 * the caller supplies the sweep's file name and hash so the record can name its source.
 */
export function deriveShareMap({ sweep, sweepFile, sweepSha256 = null, watchlist, watchlistFile = null }) {
  if (!sweep || !Array.isArray(sweep.rows)) throw new Error("share map: the sweep has no rows[]");
  if (!Number.isFinite(Date.parse(sweep.at))) throw new Error("share map: the sweep has no readable `at`");

  const oldEntries = new Map();
  for (const entry of Array.isArray(watchlist?.addresses) ? watchlist.addresses : []) {
    const key = String(entry?.payTo ?? "").trim().toLowerCase();
    if (!EVM_ADDRESS_RE.test(key) || key === ZERO_ADDRESS) continue;
    oldEntries.set(key, entry);
  }

  const found = new Map();
  let paidRows = 0;
  let rowsWithPayee = 0;
  let zeroSeen = false;
  let nonEvmSeen = new Set();
  for (const row of sweep.rows) {
    if (Number(row?.status) !== 402) continue;
    paidRows += 1;
    const payees = rowPayees(row);
    if (payees.length === 0) continue;
    rowsWithPayee += 1;
    for (const raw of payees) {
      const key = raw.toLowerCase();
      if (key === ZERO_ADDRESS) {
        zeroSeen = true;
        continue;
      }
      if (!EVM_ADDRESS_RE.test(key)) {
        nonEvmSeen.add(raw);
        continue;
      }
      const entry = found.get(key) ?? { payTo: raw, hosts: new Set() };
      if (typeof row.host === "string" && row.host.trim() !== "") entry.hosts.add(row.host.trim().toLowerCase());
      found.set(key, entry);
    }
  }

  const addresses = [];
  let added = 0;
  for (const [key, entry] of [...found.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    const old = oldEntries.get(key);
    if (!old) added += 1;
    const hosts = [...entry.hosts].sort();
    addresses.push({
      payTo: entry.payTo,
      host: hosts[0] ?? old?.host ?? null,
      name: old?.name ?? null,
      hostCount: hosts.length || old?.hostCount || 0,
      hosts: hosts.slice(0, 5).length > 0 ? hosts.slice(0, 5) : (old?.hosts ?? []),
      transfers7d: old?.transfers7d ?? null,
      cheapestUsd: old?.cheapestUsd ?? null,
      inSweep: true,
    });
  }
  const retained = [];
  for (const [key, old] of oldEntries) {
    if (found.has(key)) continue;
    retained.push(key);
    addresses.push({ ...old, payTo: old.payTo ?? key, inSweep: false });
  }
  addresses.sort((a, b) => a.payTo.toLowerCase().localeCompare(b.payTo.toLowerCase()));

  const evm = addresses.length;
  return {
    schema: SHARE_MAP_SCHEMA,
    generatedAt: new Date().toISOString(),
    network: "eip155:8453",
    asset: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
    header:
      `The share map for every published x402 share (#1837): every Base-EVM payTo and acceptPayees[] value on a ` +
      `status-402 row of ${sweepFile} (${sweep.at}), unioned with the committed watched-payTo fixture` +
      `${watchlistFile ? ` ${watchlistFile}` : ""}. The zero address is excluded, non-EVM strings cannot match Base logs, ` +
      `and the map is still a floor: a seller that rotated its payee after the sweep counts as other.`,
    sources: {
      sweep: {
        file: sweepFile,
        at: sweep.at,
        sha256: sweepSha256,
        rows: sweep.rows.length,
        paidRows,
        rowsWithPayee,
        zeroAddressSeen: zeroSeen,
        nonEvmStrings: nonEvmSeen.size,
      },
      watchlist: watchlistFile
        ? { file: watchlistFile, generatedAt: watchlist?.generatedAt ?? null, addresses: oldEntries.size }
        : null,
    },
    coverage: {
      evmAddresses: evm,
      addedFromSweep: added,
      retainedNotInSweep: retained.length,
      nonEvmStrings: nonEvmSeen.size,
      zeroAddressExcluded: true,
      floor: true,
      statement:
        `${evm.toLocaleString("en-US")} known Base-EVM x402 payees from the ${sweep.at.slice(0, 10)} host sweep and the ` +
        `committed watched-payTo fixture. A partial map: a transfer to a real x402 seller outside it counts as other, ` +
        `so every share measured on it is a floor, not a count of verified x402 calls.`,
    },
    freshness: {
      rule: "refuse to publish a share when a daily host sweep is newer than the sweep this map was derived from",
      sweepAt: sweep.at,
    },
    addresses,
  };
}

/** Problems with a committed share map; empty means it is publishable. */
export function shareMapProblems(map, { newestSweep = null } = {}) {
  const problems = [];
  if (!map || typeof map !== "object") return ["the share map is missing"];
  if (map.schema !== SHARE_MAP_SCHEMA) problems.push(`schema is ${JSON.stringify(map.schema)}, expected ${SHARE_MAP_SCHEMA}`);
  const addresses = Array.isArray(map.addresses) ? map.addresses : [];
  if (addresses.length === 0) problems.push("the share map holds no addresses");
  const seen = new Set();
  let zero = false;
  for (const entry of addresses) {
    const key = String(entry?.payTo ?? "").toLowerCase();
    if (!EVM_ADDRESS_RE.test(key)) problems.push(`the share map holds an entry that is not a Base-EVM address: ${String(entry?.payTo)}`);
    if (key === ZERO_ADDRESS) zero = true;
    if (seen.has(key)) problems.push(`the share map repeats ${entry?.payTo}`);
    seen.add(key);
  }
  if (zero) problems.push("the share map includes the zero address, which is a burn address, not a seller");
  if (map.coverage?.evmAddresses !== addresses.length) {
    problems.push(`coverage names ${map.coverage?.evmAddresses} addresses but the map holds ${addresses.length}`);
  }
  if (map.coverage?.floor !== true) problems.push("the share map does not state that it is a floor");
  const sweepAt = map.sources?.sweep?.at;
  if (!Number.isFinite(Date.parse(sweepAt))) problems.push("the share map does not name the sweep it was derived from");
  if (newestSweep && Number.isFinite(Date.parse(sweepAt)) && Date.parse(newestSweep.at) > Date.parse(sweepAt)) {
    problems.push(
      `the share map is stale: ${newestSweep.file}@${newestSweep.at} is newer than the map's ${sweepAt} sweep`,
    );
  }
  return problems;
}
