/**
 * R588 / #1621 — the EVM coverage of the 126 Solana-first hosts.
 *
 * The earlier R557 20-host sample was optimistic. R588 re-probed all 126 hosts at
 * their recorded path/method and decoded the full `accepts[]`: 123 answered 402, **70 advertise an
 * `eip155:` accept** and **53 are Solana-only** (70 + 53 = 123; 3 did not answer 402). The 70 bring
 * **55 distinct EVM payees** — 50 new to the 12-16 sweep's EVM map, 2 shared with hosts outside the
 * cohort and 8 shared inside it (25 hosts).
 *
 * Every figure is read from `non-evm-cohort.generated.json`, derived by
 * `scripts/gen-non-evm-cohort.mjs` from the committed R588 captures and the 12-16 clean-pass sweep.
 * The raw accepts are kept per host so a Solana-first/EVM-second accepts array records both payees:
 * the Solana payee is not allowed to hide the EVM payee behind it.
 */
import GENERATED from "@/lib/non-evm-cohort.generated.json";

export interface NonEvmCohortAccept {
  network: string;
  payTo: string;
}

export interface NonEvmCohortHost {
  host: string;
  status: number | null;
  solanafirst: string;
  networks: string[];
  accepts: NonEvmCohortAccept[];
}

export interface NonEvmCohortSharedWithin {
  payee: string;
  hosts: string[];
  hostCount: number;
}

export interface NonEvmCohortSharedOutside {
  payee: string;
  cohortHosts: string[];
  outsideHosts: string[];
}

export interface NonEvmCohortSourceFile {
  file: string;
  sha256: string;
}

export interface NonEvmCohortCounts {
  hosts: number;
  answered402: number;
  otherStatus: number;
  hostsAlsoEVM: number;
  solanaOnly: number;
  evmPayees: number;
  evmPayeesInSweepMap: number;
  evmPayeesNewToSweepMap: number;
  evmPayeesSharedOutside: number;
  evmPayeesSharedWithin: number;
  hostsOnSharedWithin: number;
}

export interface NonEvmCohortRecord {
  schema: string;
  measured_at: string | null;
  captured_at: string | null;
  probe: string | null;
  source_state: string | null;
  sources: {
    r588_full_accepts: NonEvmCohortSourceFile;
    r588_summary: NonEvmCohortSourceFile;
    sweep_map: NonEvmCohortSourceFile & { payees: number };
    shared_payee_attribution: NonEvmCohortSourceFile;
  };
  counts: NonEvmCohortCounts;
  status_breakdown: Record<string, number>;
  sharedWithinCohort: NonEvmCohortSharedWithin[];
  sharedOutside: NonEvmCohortSharedOutside[];
  sweepMapPayees: string[];
  hosts: NonEvmCohortHost[];
}

export interface CohortPayeeRow {
  payee: string;
  hosts: string[];
  networks: string[];
  shared: "within" | "outside" | null;
  inSweepMap: boolean;
  newToSweepMap: boolean;
}

export interface RecordedAcceptsPayees {
  evm: string[];
  solana: string[];
  all: string[];
  networks: string[];
}

export interface SolanaPayeeHosts {
  hosts: string[];
  evmHosts: { host: string; evmPayees: string[] }[];
}

export const NON_EVM_COHORT = GENERATED as unknown as NonEvmCohortRecord;

export const NON_EVM_COHORT_RULE =
  "This is the full 126-host read that replaces the earlier 20-host sample. A host counts as advertising an EVM payee when its decoded accepts[] carries an eip155: entry; a shared EVM payee cannot be attributed to one Solana-first host.";

const COUNT = new Intl.NumberFormat("en-US");

export function formatCohortCount(value: number): string {
  return COUNT.format(value);
}

function sharedWithinSet(record: NonEvmCohortRecord): Set<string> {
  return new Set(record.sharedWithinCohort.map((row) => row.payee.toLowerCase()));
}

function sharedOutsideSet(record: NonEvmCohortRecord): Set<string> {
  return new Set(record.sharedOutside.map((row) => row.payee.toLowerCase()));
}

/**
 * Record every payee an accept set names, not only the first one. A Solana-first host whose
 * accepts are `[solana, eip155]` therefore records both the Solana payee and the EVM payee behind it.
 * EVM addresses dedupe case-insensitively; Solana addresses are case-sensitive base58.
 */
export function recordedPayeesFromAccepts(accepts: readonly NonEvmCohortAccept[]): RecordedAcceptsPayees {
  const evm: string[] = [];
  const solana: string[] = [];
  const all: string[] = [];
  const networks = new Set<string>();
  const evmSeen = new Set<string>();
  for (const accept of accepts ?? []) {
    const payTo = typeof accept?.payTo === "string" ? accept.payTo.trim() : "";
    const network = typeof accept?.network === "string" ? accept.network.trim() : "";
    if (!payTo) continue;
    if (network) networks.add(network);
    if (network.startsWith("eip155:")) {
      const key = payTo.toLowerCase();
      if (evmSeen.has(key)) continue;
      evmSeen.add(key);
      evm.push(payTo);
      all.push(payTo);
    } else if (network.startsWith("solana:")) {
      if (solana.includes(payTo)) continue;
      solana.push(payTo);
      all.push(payTo);
    } else {
      if (all.includes(payTo)) continue;
      all.push(payTo);
    }
  }
  return { evm, solana, all, networks: [...networks] };
}

/** The 55 EVM payees behind the cohort, built from the hosts' recorded accepts. */
export function cohortPayees(record: NonEvmCohortRecord = NON_EVM_COHORT): CohortPayeeRow[] {
  const within = sharedWithinSet(record);
  const outside = sharedOutsideSet(record);
  const sweep = new Set(record.sweepMapPayees.map((payee) => payee.toLowerCase()));
  const byKey = new Map<string, { payee: string; hosts: Set<string>; networks: Set<string> }>();
  for (const host of record.hosts) {
    const derived = recordedPayeesFromAccepts(host.accepts);
    for (const payee of derived.evm) {
      const key = payee.toLowerCase();
      if (!byKey.has(key)) byKey.set(key, { payee, hosts: new Set(), networks: new Set() });
      const entry = byKey.get(key)!;
      entry.hosts.add(host.host);
      for (const accept of host.accepts) {
        if (accept.network.startsWith("eip155:") && accept.payTo.trim().toLowerCase() === key) {
          entry.networks.add(accept.network);
        }
      }
    }
  }
  return [...byKey.entries()]
    .map(([key, entry]) => ({
      payee: entry.payee,
      hosts: [...entry.hosts].sort(),
      networks: [...entry.networks].sort(),
      shared: within.has(key) ? ("within" as const) : outside.has(key) ? ("outside" as const) : null,
      inSweepMap: sweep.has(key),
      newToSweepMap: !sweep.has(key),
    }))
    .sort((a, b) => b.hosts.length - a.hosts.length || a.payee.localeCompare(b.payee));
}

export function cohortPayeeRow(
  address: string,
  record: NonEvmCohortRecord = NON_EVM_COHORT,
): CohortPayeeRow | null {
  const clean = String(address ?? "").trim().toLowerCase();
  if (!clean) return null;
  return cohortPayees(record).find((row) => row.payee.toLowerCase() === clean) ?? null;
}

/**
 * Hosts whose Solana payee is the address named first, with the EVM accepts those same hosts
 * advertise behind it. A host can name the Solana payee as its recorded first payee or in its
 * current Solana accept; both are checked so a changed Solana payee does not hide the EVM accept.
 */
export function cohortHostsForSolanaPayee(
  address: string,
  record: NonEvmCohortRecord = NON_EVM_COHORT,
): SolanaPayeeHosts {
  const clean = String(address ?? "").trim();
  const hosts: string[] = [];
  const evmHosts: { host: string; evmPayees: string[] }[] = [];
  if (!clean) return { hosts, evmHosts };
  for (const host of record.hosts) {
    const derived = recordedPayeesFromAccepts(host.accepts);
    const isNamed = host.solanafirst === clean || derived.solana.includes(clean);
    if (!isNamed) continue;
    hosts.push(host.host);
    if (derived.evm.length > 0) evmHosts.push({ host: host.host, evmPayees: derived.evm });
  }
  return { hosts: hosts.sort(), evmHosts };
}

/** Refuse a tampered or partial artefact before rendering a figure. */
export function assertNonEvmCohort(record: NonEvmCohortRecord = NON_EVM_COHORT): void {
  const fail = (message: string): never => {
    throw new Error(`non-evm-cohort: ${message}`);
  };
  if (record.schema !== "paystage-non-evm-cohort/v1") fail(`unexpected schema ${String(record.schema)}`);
  if (record.hosts.length !== record.counts.hosts) fail("hosts count does not reconcile to the host rows");
  const payees = cohortPayees(record);
  if (payees.length !== record.counts.evmPayees) {
    fail(`derived ${payees.length} EVM payees, artefact says ${record.counts.evmPayees}`);
  }
  const hostsWithEvm = record.hosts.filter((host) => recordedPayeesFromAccepts(host.accepts).evm.length > 0).length;
  if (hostsWithEvm !== record.counts.hostsAlsoEVM) fail("hosts advertising an EVM payee do not match the count");
  const answered402 = record.hosts.filter((host) => host.status === 402).length;
  if (answered402 !== record.counts.answered402) fail("402 host count does not match the rows");
  if (record.counts.otherStatus !== record.counts.hosts - record.counts.answered402) {
    fail("non-402 host count does not reconcile to the host total");
  }
  const solanaOnly = record.hosts.filter(
    (host) => host.status === 402 && recordedPayeesFromAccepts(host.accepts).evm.length === 0,
  ).length;
  if (solanaOnly !== record.counts.solanaOnly) fail("Solana-only host count does not match the rows");
  if (record.sharedWithinCohort.length !== record.counts.evmPayeesSharedWithin) {
    fail("within-cohort shared payee count does not reconcile");
  }
  if (record.sharedOutside.length !== record.counts.evmPayeesSharedOutside) {
    fail("outside shared payee count does not reconcile");
  }
  const sharedHosts = record.sharedWithinCohort.reduce((sum, row) => sum + row.hostCount, 0);
  if (sharedHosts !== record.counts.hostsOnSharedWithin) fail("hosts on within-cohort shared payees do not reconcile");
  if (record.sweepMapPayees.length !== record.counts.evmPayeesInSweepMap) {
    fail("sweep-map payee count does not reconcile");
  }
  for (const payee of [...record.sharedWithinCohort, ...record.sharedOutside]) {
    if (!payees.some((row) => row.payee.toLowerCase() === payee.payee.toLowerCase())) {
      fail(`shared payee ${payee.payee} is not one of the cohort's EVM payees`);
    }
  }
  for (const row of record.sharedWithinCohort) {
    if (row.hosts.length < 2) fail(`shared payee ${row.payee} has fewer than two cohort hosts`);
    if (row.hostCount !== row.hosts.length) fail(`shared payee ${row.payee} host count does not match its host list`);
  }
  for (const row of record.sharedOutside) {
    if (row.outsideHosts.length === 0) fail(`outside-shared payee ${row.payee} has no outside host`);
    if (row.cohortHosts.length === 0) fail(`outside-shared payee ${row.payee} has no cohort host`);
  }
}

export function cohortHeadlineSentence(record: NonEvmCohortRecord = NON_EVM_COHORT): string {
  const { hosts, hostsAlsoEVM, solanaOnly } = record.counts;
  const pct = ((hostsAlsoEVM / hosts) * 100).toFixed(1);
  return (
    `${formatCohortCount(hostsAlsoEVM)} of ${formatCohortCount(hosts)} Solana-first hosts also advertise an EVM payee ` +
    `(${pct}%; ${formatCohortCount(solanaOnly)} Solana-only).`
  );
}

export function cohortPayeeBreakdownSentence(record: NonEvmCohortRecord = NON_EVM_COHORT): string {
  const c = record.counts;
  return (
    `The ${formatCohortCount(c.hostsAlsoEVM)} bring ${formatCohortCount(c.evmPayees)} distinct EVM payees — ` +
    `${formatCohortCount(c.evmPayeesNewToSweepMap)} new to the 12-16 sweep's EVM map, ` +
    `${formatCohortCount(c.evmPayeesSharedOutside)} shared with outside hosts, and ` +
    `${formatCohortCount(c.evmPayeesSharedWithin)} shared inside the cohort (${formatCohortCount(c.hostsOnSharedWithin)} hosts).`
  );
}

export function cohortStatusSentence(record: NonEvmCohortRecord = NON_EVM_COHORT): string {
  const c = record.counts;
  return (
    `Of the ${formatCohortCount(c.hosts)} hosts, ${formatCohortCount(c.answered402)} answered 402; the remaining ` +
    `${formatCohortCount(c.otherStatus)} are outside the EVM/Solana split.`
  );
}

export function cohortProvenanceSentence(record: NonEvmCohortRecord = NON_EVM_COHORT): string {
  const date = record.measured_at?.slice(0, 10) ?? "2026-12-18";
  return (
    `Provenance: R588, ${date} — ${record.sources.r588_full_accepts.file}; ` +
    `summary ${record.sources.r588_summary.file}; sweep map ${record.sources.sweep_map.file}.`
  );
}

/** A short label for a payee's sharing state, for the payee and wallet pages. */
export function cohortPayeeSharingLabel(row: CohortPayeeRow): string {
  if (row.shared === "outside") return "shared with outside hosts";
  if (row.shared === "within") return "shared inside the cohort";
  return "one host in the cohort";
}

/** The provenance line for the payee line: the first URL the reader can check. */
export function cohortPayeeProvenanceSentence(row: CohortPayeeRow, record: NonEvmCohortRecord = NON_EVM_COHORT): string {
  const date = record.measured_at?.slice(0, 10) ?? "2026-12-18";
  return (
    `R588, ${date} — ${record.sources.r588_full_accepts.file}. ` +
    `${row.newToSweepMap ? "Not in the 12-16 sweep's EVM map." : "In the 12-16 sweep's EVM map."}`
  );
}

export function shortCohortAddress(address: string): string {
  const clean = String(address ?? "").trim();
  if (clean.length <= 18) return clean;
  return `${clean.slice(0, 8)}…${clean.slice(-6)}`;
}
