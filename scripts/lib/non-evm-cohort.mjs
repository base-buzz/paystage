/**
 * Derive the EVM-payee coverage of the 126 Solana-first hosts from R588 (#1621).
 *
 * R588 re-probed every Solana-first host at its recorded path/method and decoded the full
 * `accepts[]` block. The earlier R557 20-host sample was not the full read: of the 123 hosts
 * that answered a 402, 70 advertise an `eip155:` accept and 53 are Solana-only. The 70 bring 55
 * distinct EVM payees; 50 are not in the 12-16 sweep's EVM map, 2 are shared with hosts outside the
 * cohort and 8 are shared inside it (25 hosts).
 *
 * Everything here is a derivation from committed captures. No number is typed into the page.
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");

export const SOURCES = Object.freeze({
  r588: "docs/research/r588-solana-hosts-full-accepts-2026-12-18.json",
  r588Summary: "docs/research/r588-solana-evm-payee-summary-2026-12-18.json",
  sweep: "docs/research/r455-fresh-host-sweep-2026-12-16.json",
  shared: "apps/console/src/lib/shared-payee-attribution.generated.json",
  output: "apps/console/src/lib/non-evm-cohort.generated.json",
});

/** The R588 read this record corrects; asserted so a changed capture cannot quietly change the copy. */
export const EXPECTED = Object.freeze({
  hosts: 126,
  answered402: 123,
  otherStatus: 3,
  hostsAlsoEVM: 70,
  solanaOnly: 53,
  evmPayees: 55,
  evmPayeesInSweepMap: 5,
  evmPayeesNew: 50,
  evmPayeesSharedOutside: 2,
  evmPayeesSharedWithin: 8,
  hostsOnSharedWithin: 25,
  sweepEvmPayees: 2463,
});

const ZERO_ADDRESS = `0x${"0".repeat(40)}`;

export function sha256(text) {
  return createHash("sha256").update(text).digest("hex");
}

function readJson(root, relative) {
  const path = join(root, relative);
  if (!existsSync(path)) throw new Error(`missing source ${relative}`);
  const text = readFileSync(path, "utf8");
  return { file: relative, text, sha256: sha256(text), data: JSON.parse(text) };
}

export function loadInputs(root = ROOT) {
  const r588 = readJson(root, SOURCES.r588);
  const r588Summary = readJson(root, SOURCES.r588Summary);
  const sweep = readJson(root, SOURCES.sweep);
  const shared = readJson(root, SOURCES.shared);
  return { r588, r588Summary, sweep, shared };
}

const lower = (value) => String(value ?? "").trim().toLowerCase();
const isEvmAddress = (value) => /^0x[0-9a-f]{40}$/.test(lower(value));

function displayEvm(value) {
  return String(value ?? "").trim();
}

function canonicalEvm(value) {
  const clean = lower(value);
  return isEvmAddress(clean) ? clean : null;
}

function acceptEntriesOf(host) {
  const entries = [];
  for (const accept of host.solana ?? []) {
    if (!accept || typeof accept.payTo !== "string" || accept.payTo.trim() === "") continue;
    entries.push({ network: String(accept.network ?? ""), payTo: accept.payTo.trim() });
  }
  for (const accept of host.evm ?? []) {
    if (!accept || typeof accept.payTo !== "string" || accept.payTo.trim() === "") continue;
    entries.push({ network: String(accept.network ?? ""), payTo: accept.payTo.trim() });
  }
  return entries;
}

/**
 * Rebuild the host's `accepts[]` order from the R588 `networks` list so a Solana-first host keeps
 * its Solana accept first and the EVM accept is recorded as a second accept, not dropped. Any
 * accept whose network was not listed is appended rather than discarded.
 */
function orderedAccepts(host) {
  const entries = acceptEntriesOf(host).map((entry, index) => ({ entry, index, used: false }));
  const ordered = [];
  for (const network of host.networks ?? []) {
    for (const item of entries) {
      if (!item.used && item.entry.network === network) {
        item.used = true;
        ordered.push(item.entry);
      }
    }
  }
  for (const item of entries) {
    if (!item.used) ordered.push(item.entry);
  }
  return ordered;
}

function sweepEvmPayeeSet(sweep) {
  const set = new Set();
  for (const row of sweep.rows ?? []) {
    const payee = canonicalEvm(row?.payTo);
    if (payee && payee !== ZERO_ADDRESS) set.add(payee);
  }
  return set;
}

/** The pure derivation used by the generator and its `--check` path. */
export function deriveCohort(inputs) {
  const r588 = inputs.r588.data;
  const summary = inputs.r588Summary.data;
  const sweep = inputs.sweep.data;
  const shared = inputs.shared.data;

  if (!Array.isArray(r588.hosts) || r588.hosts.length !== EXPECTED.hosts) {
    throw new Error(`R588 has ${r588.hosts?.length ?? "no"} hosts, expected ${EXPECTED.hosts}`);
  }

  const hosts = [...r588.hosts]
    .map((host) => {
      const accepts = orderedAccepts(host);
      return {
        host: String(host.host ?? "").trim(),
        status: typeof host.status === "number" ? host.status : null,
        solanafirst: String(host.solanafirst ?? "").trim(),
        networks: Array.isArray(host.networks) ? [...new Set(host.networks.map(String))] : [],
        accepts,
      };
    })
    .filter((host) => host.host !== "")
    .sort((a, b) => a.host.localeCompare(b.host));
  if (hosts.length !== EXPECTED.hosts) throw new Error(`R588 host rows are ${hosts.length}, expected ${EXPECTED.hosts}`);

  const hostsAlsoEVM = hosts.filter((host) => host.accepts.some((accept) => accept.network.startsWith("eip155:"))).length;
  const answered402 = hosts.filter((host) => host.status === 402).length;
  const solanaOnly = hosts.filter(
    (host) => host.status === 402 && !host.accepts.some((accept) => accept.network.startsWith("eip155:")),
  ).length;

  const payees = new Map();
  for (const host of hosts) {
    for (const accept of host.accepts) {
      if (!accept.network.startsWith("eip155:")) continue;
      const key = canonicalEvm(accept.payTo);
      if (!key) throw new Error(`R588 host ${host.host} has an eip155 accept without an EVM payee: ${accept.payTo}`);
      if (!payees.has(key)) payees.set(key, { payee: displayEvm(accept.payTo), hosts: new Set(), networks: new Set() });
      payees.get(key).hosts.add(host.host);
      payees.get(key).networks.add(accept.network);
    }
  }

  const sweepPayees = sweepEvmPayeeSet(sweep);
  const inSweepMap = [...payees.keys()].filter((payee) => sweepPayees.has(payee)).sort();
  const newToSweepMap = [...payees.keys()].filter((payee) => !sweepPayees.has(payee)).sort();

  const within = Array.isArray(summary.sharedWithinCohort) ? summary.sharedWithinCohort : [];
  const outside = Array.isArray(summary.sharedOutside) ? summary.sharedOutside : [];
  const sharedWithinCohort = within.map((row) => ({
    payee: displayEvm(row.payee),
    hosts: [...new Set((row.hosts ?? []).map(String))].sort(),
    hostCount: Number(row.hostCount ?? row.hosts?.length ?? 0),
  }));
  const sharedOutside = outside.map((row) => ({
    payee: displayEvm(row.payee),
    cohortHosts: [...(payees.get(canonicalEvm(row.payee))?.hosts ?? [])].sort(),
    outsideHosts: [...new Set((row.sweepHosts ?? []).map(String))].sort(),
  }));

  const counts = {
    hosts: hosts.length,
    answered402,
    otherStatus: hosts.length - answered402,
    hostsAlsoEVM,
    solanaOnly,
    evmPayees: payees.size,
    evmPayeesInSweepMap: inSweepMap.length,
    evmPayeesNewToSweepMap: newToSweepMap.length,
    evmPayeesSharedOutside: sharedOutside.length,
    evmPayeesSharedWithin: sharedWithinCohort.length,
    hostsOnSharedWithin: sharedWithinCohort.reduce((sum, row) => sum + row.hostCount, 0),
  };

  const expected = {
    hosts: EXPECTED.hosts,
    answered402: EXPECTED.answered402,
    otherStatus: EXPECTED.otherStatus,
    hostsAlsoEVM: EXPECTED.hostsAlsoEVM,
    solanaOnly: EXPECTED.solanaOnly,
    evmPayees: EXPECTED.evmPayees,
    evmPayeesInSweepMap: EXPECTED.evmPayeesInSweepMap,
    evmPayeesNewToSweepMap: EXPECTED.evmPayeesNew,
    evmPayeesSharedOutside: EXPECTED.evmPayeesSharedOutside,
    evmPayeesSharedWithin: EXPECTED.evmPayeesSharedWithin,
    hostsOnSharedWithin: EXPECTED.hostsOnSharedWithin,
  };
  for (const [key, value] of Object.entries(expected)) {
    if (counts[key] !== value) throw new Error(`derived ${key} is ${counts[key]}, expected ${value}`);
  }
  if (sweepPayees.size !== EXPECTED.sweepEvmPayees) {
    throw new Error(`12-16 sweep EVM map has ${sweepPayees.size} distinct non-zero payees, expected ${EXPECTED.sweepEvmPayees}`);
  }

  const withinSet = new Set(sharedWithinCohort.map((row) => lower(row.payee)));
  const outsideSet = new Set(sharedOutside.map((row) => lower(row.payee)));
  if (withinSet.size !== sharedWithinCohort.length) throw new Error("sharedWithinCohort repeats a payee");
  if (outsideSet.size !== sharedOutside.length) throw new Error("sharedOutside repeats a payee");
  for (const payee of [...withinSet, ...outsideSet]) {
    if (!payees.has(payee)) throw new Error(`shared payee ${payee} is not one of the 55 EVM payees behind the cohort`);
  }
  const sharedAttributionPayees = new Set((shared.payees ?? []).map((row) => lower(row.payee)));
  const cohortSharedPayees = new Set([...withinSet, ...outsideSet]);
  if (cohortSharedPayees.size !== sharedAttributionPayees.size) {
    throw new Error(
      `R588 lists ${cohortSharedPayees.size} shared payees, the shared-payee attribution lists ${sharedAttributionPayees.size}`,
    );
  }
  for (const payee of cohortSharedPayees) {
    if (!sharedAttributionPayees.has(payee)) {
      throw new Error(`shared payee ${payee} is missing from the shared-payee attribution`);
    }
  }
  for (const row of sharedWithinCohort) {
    const actual = [...(payees.get(lower(row.payee))?.hosts ?? [])].sort();
    if (JSON.stringify(actual) !== JSON.stringify(row.hosts)) {
      throw new Error(`shared within payee ${row.payee} hosts do not match its accepted hosts`);
    }
    if (row.hostCount !== row.hosts.length) throw new Error(`shared within payee ${row.payee} hostCount does not match hosts`);
  }
  for (const row of sharedOutside) {
    if (row.outsideHosts.length === 0) throw new Error(`shared outside payee ${row.payee} has no outside host`);
    if (row.cohortHosts.length === 0) throw new Error(`shared outside payee ${row.payee} is not advertised by a cohort host`);
  }

  const statusBreakdown = {};
  for (const host of hosts) {
    const key = host.status === null ? "none" : String(host.status);
    statusBreakdown[key] = (statusBreakdown[key] ?? 0) + 1;
  }

  return {
    schema: "paystage-non-evm-cohort/v1",
    measured_at: summary.measuredAt ?? r588.at ?? null,
    captured_at: r588.at ?? null,
    probe: summary.probe ?? null,
    source_state: summary.source ?? null,
    sources: {
      r588_full_accepts: { file: inputs.r588.file, sha256: inputs.r588.sha256 },
      r588_summary: { file: inputs.r588Summary.file, sha256: inputs.r588Summary.sha256 },
      sweep_map: {
        file: inputs.sweep.file,
        sha256: inputs.sweep.sha256,
        payees: sweepPayees.size,
      },
      shared_payee_attribution: { file: inputs.shared.file, sha256: inputs.shared.sha256 },
    },
    counts,
    status_breakdown: statusBreakdown,
    sharedWithinCohort,
    sharedOutside,
    sweepMapPayees: inSweepMap.map((key) => displayEvm(payees.get(key).payee)),
    hosts,
  };
}

export function serialise(record) {
  return `${JSON.stringify(record, null, 2)}\n`;
}

export function build(root = ROOT) {
  const inputs = loadInputs(root);
  const record = deriveCohort(inputs);
  return { record, generatedText: serialise(record) };
}
