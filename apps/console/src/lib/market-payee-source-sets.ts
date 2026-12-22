/**
 * #1830 / R788 — the payee set per host, from both sources.
 *
 * Every field is read from `market-payee-source-sets.generated.json`, derived by
 * `scripts/gen-market-payee-source-sets.mjs` from the committed R788 research artefact. The two
 * sources are the 402 challenge's `payTo` per network (the path that answered) and the observatory
 * provider report's `payoutAddresses` (the host's per-route payees plus any shared payee set). They
 * agree on 7 of the 10 top sellers measured on 2026-12-21 and differ on three, and every sentence
 * here says which host and which source a difference belongs to.
 *
 * Two caveats travel with every figure and are part of it, not footnotes:
 *
 *   - **a payee is a treasury, not an x402-only wallet** (R57/R262): it may take non-x402 flows, so
 *     inflow to it cannot be read as x402 revenue;
 *   - **x402 is 9.0% of Base USDC transfers by count and 0.02% by value** (R777): a wider payee set is
 *     a wider set of addresses money reaches, never a wider x402 revenue.
 */
import generated from "@/lib/market-payee-source-sets.generated.json";

export interface PayeeSourceEntry {
  address: string;
  network: string;
  raw: { address: string; network: string };
  accepts: number;
}

export interface PayeeSourceDiffEntry extends PayeeSourceEntry {
  class: "shared" | "per-route" | "unconfirmed";
  basis: string | null;
}

export interface PayeeSourceHost {
  host: string;
  challengeStatus: number | null;
  challengeRead: boolean;
  challengeUnreadReason: string | null;
  challengeBasis: string | null;
  reportBasis: string | null;
  challenge: PayeeSourceEntry[];
  report: PayeeSourceEntry[];
  challengeCount: number;
  reportCount: number;
  reportOnly: PayeeSourceDiffEntry[];
  challengeOnly: PayeeSourceEntry[];
  reportOnlyCount: number;
  challengeOnlyCount: number;
  byClass: Record<"shared" | "per-route" | "unconfirmed", { entries: number; addresses: number; rows: PayeeSourceDiffEntry[] }>;
  agrees: boolean;
  wider: boolean;
  notes: string | null;
}

export interface PayeeSourceCaveat {
  text: string;
  basis: string[];
  evidence: string | null;
}

export interface PayeeSourceRecord {
  schema: string;
  at: string | null;
  sources: {
    challenge: { file?: string; at?: string; field?: string };
    report: { research?: string[]; endpoint?: string; at?: string; note?: string };
    research?: { file: string; sha256: string };
  };
  networkAliases: Record<string, string>;
  sharedSet: { label: string | null; addresses: string[]; basis: string | null };
  caveats: {
    treasury: PayeeSourceCaveat | null;
    x402Share: (PayeeSourceCaveat & { countSharePct: number | null; valueSharePct: number | null }) | null;
  };
  hosts: PayeeSourceHost[];
  totals: {
    hosts: number;
    hostsAgree: number;
    hostsReportWider: number;
    hostsChallengeUnread: number;
    reportOnlyEntries: number;
    challengeOnlyEntries: number;
  };
}

export const PAYEE_SOURCE_SETS = generated as unknown as PayeeSourceRecord;

/** The hosts whose two sources differ, in report order. */
export function differingHosts(record: PayeeSourceRecord = PAYEE_SOURCE_SETS): PayeeSourceHost[] {
  return record.hosts.filter((row) => row.reportOnlyCount > 0 || row.challengeOnlyCount > 0 || !row.challengeRead);
}

/** Short address for a cell; the full address stays in the title and the artefact. */
export function shortPayee(address: string): string {
  if (address.length <= 16) return address;
  return `${address.slice(0, 8)}…${address.slice(-4)}`;
}

/** One host's headline: what each source named, and what only one of them did. */
export function hostSourceSentence(row: PayeeSourceHost): string {
  const challenge = row.challengeRead
    ? `the 402 challenge names ${row.challengeCount} (address, network) ${row.challengeCount === 1 ? "entry" : "entries"}`
    : `the 402 challenge could not be read (${row.challengeUnreadReason ?? "no challenge"})`;
  const report = `the observatory report names ${row.reportCount}`;
  if (!row.challengeRead) {
    return `${row.host}: ${challenge}; ${report}, so the difference is unconfirmed rather than measured.`;
  }
  if (row.reportOnlyCount === 0 && row.challengeOnlyCount === 0) {
    return `${row.host}: ${challenge} and ${report} — the same set.`;
  }
  return (
    `${row.host}: ${challenge} and ${report} — ${row.reportOnlyCount} report-only ` +
    `(${row.challengeOnlyCount} challenge-only). ${row.reportOnlyCount > 0 ? "The report is wider than the challenge path." : ""}`
  ).trim();
}

/** The report-only entries grouped by what they are, named per host. */
export function reportOnlySentence(row: PayeeSourceHost): string {
  if (row.reportOnlyCount === 0) {
    return row.challengeRead ? `${row.host}: no report-only payee.` : `${row.host}: the challenge was unread, so nothing is proven report-only.`;
  }
  const parts: string[] = [];
  if (row.byClass.shared.entries > 0) parts.push(`${row.byClass.shared.entries} from the bitrefill shared set`);
  if (row.byClass["per-route"].entries > 0) parts.push(`${row.byClass["per-route"].entries} a per-route payee`);
  if (row.byClass.unconfirmed.entries > 0) parts.push(`${row.byClass.unconfirmed.entries} unconfirmed`);
  const suffix = row.challengeRead ? "" : " (the challenge was unread, so these are not proven differences)";
  return `${row.host}: ${row.reportOnlyCount} report-only ${row.reportOnlyCount === 1 ? "entry" : "entries"} — ${parts.join(", ")}${suffix}.`;
}

/** The treasury label, with its priors. */
export function treasuryCaveatSentence(record: PayeeSourceRecord = PAYEE_SOURCE_SETS): string {
  const caveat = record.caveats.treasury;
  if (!caveat) return "A payee is a treasury address, not an x402-only wallet.";
  return `${caveat.text} (${caveat.basis.join(", ")})`;
}

/** The x402-share caveat, with its numbers and its prior. */
export function x402ShareCaveatSentence(record: PayeeSourceRecord = PAYEE_SOURCE_SETS): string {
  const caveat = record.caveats.x402Share;
  if (!caveat) return "x402 is a small slice of Base USDC activity.";
  return `${caveat.text} (${caveat.basis.join(", ")})`;
}

/** Where both sets came from, dated. */
export function payeeSourceProvenanceSentence(record: PayeeSourceRecord = PAYEE_SOURCE_SETS): string {
  const challenge = record.sources.challenge;
  const report = record.sources.report;
  return (
    `The challenge set is the ${challenge.at ?? "undated"} host sweep (${challenge.file ?? "unstated file"}), ` +
    `read per network on one probe path; the report set is ${report.endpoint ?? "the observatory report"} ` +
    `read ${report.at ?? "on an unstated date"} (${(report.research ?? []).join(", ")}). ` +
    `Addresses are compared as (address, network) pairs; the network label "base" is eip155:8453.`
  );
}

export const PAYEE_SOURCE_LIMITS = [
  "The challenge set is one probe path per host: a host can name different payees on other routes, so the challenge column is a path, not the host's whole set.",
  "The report's payoutAddresses is the union of a host's per-route payees and any shared payee set, so a report-only address is not automatically the host's own.",
  "A payee is a treasury, not an x402-only wallet (R57/R262): address inflow is not x402 revenue, and x402 is 9.0% of Base USDC transfers by count and 0.02% by value (R777).",
] as const;
