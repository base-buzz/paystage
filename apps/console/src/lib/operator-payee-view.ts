/**
 * #1318 — the 402board operator/payee view.
 *
 * The 2026-12-15 census has 428 payees shared across more than one host row. The observatory's
 * `income7dUsd` is per payee and repeated on every host sharing it, so a shared payee's income is
 * counted once here, never summed across its host rows. The HALOWERK row is attributed from the
 * shared settlement payee plus the operator's own site and labelled as an inference: a shared
 * settlement wallet is not proof of one company — say "one payee, 126 hosts".
 */
import generated from "@/lib/operator-payee-view.generated.json";

export interface OperatorPayeeAttribution {
  label: string;
  site: string;
  siteClaim: string;
  basis: string;
  labelled: string;
  caveat: string;
}

export interface OperatorPayeeRow {
  payee: string;
  host_count: number;
  hosts: string[];
  resources_cdp: number;
  resources_circle: number;
  resources_cdp_committed_snapshot: number;
  resources_note?: string;
  income7dUsd: number | null;
  incomeHostsReporting: number;
  distinctIncomeValues: number;
  hostSum7dUsd: number;
  operator: string | null;
  attribution: OperatorPayeeAttribution | null;
  halowerk_com_hosts?: number;
  netzhandwerker_de_hosts?: number;
  halowerk_com_hostSum7dUsd?: number;
}

export interface OperatorPayeeViewRecord {
  schema: string;
  at: string;
  title: string;
  method: Record<string, string>;
  summary: {
    hosts: number;
    hosts_with_payee_set: number;
    hosts_without_payee_set: number;
    hosts_with_multiple_payees: number;
    distinct_payees: number;
    shared_payees: number;
    shared_host_rows: number;
  };
  headline: {
    payee: string;
    operator: string;
    host_count: number;
    halowerk_com_hosts: number;
    netzhandwerker_de_hosts: number;
    resources_cdp: number;
    resources_cdp_committed_snapshot: number;
    income7dUsd: number;
    hostSum7dUsd: number;
    halowerk_com_hostSum7dUsd: number;
    sentence: string;
    resourceNote: string;
    attribution: OperatorPayeeAttribution;
  };
  rows: OperatorPayeeRow[];
}

const SCHEMA = "operator-payee-view/v1";

export function readOperatorPayeeView(record: unknown = generated): OperatorPayeeViewRecord {
  const candidate = record as Partial<OperatorPayeeViewRecord> | null;
  if (!candidate || typeof candidate !== "object") throw new Error("operator-payee-view: the committed view is not an object");
  if (candidate.schema !== SCHEMA) throw new Error(`operator-payee-view: schema is ${JSON.stringify(candidate.schema)}, expected ${SCHEMA}`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(candidate.at ?? ""))) throw new Error("operator-payee-view: the view has no YYYY-MM-DD date");
  if (!Array.isArray(candidate.rows) || candidate.rows.length === 0) throw new Error("operator-payee-view: rows[] is missing or empty");
  if (candidate.rows.length !== candidate.summary?.shared_payees) throw new Error("operator-payee-view: summary.shared_payees disagrees with rows");
  const seen = new Set<string>();
  for (const row of candidate.rows) {
    if (!row || typeof row.payee !== "string" || row.payee !== row.payee.toLowerCase()) throw new Error("operator-payee-view: a row has an invalid payee");
    if (seen.has(row.payee)) throw new Error(`operator-payee-view: duplicate payee ${row.payee}`);
    seen.add(row.payee);
    if (!Array.isArray(row.hosts) || row.host_count !== row.hosts.length || row.host_count < 2) {
      throw new Error(`operator-payee-view: ${row.payee} host_count disagrees with its host rows`);
    }
    if (row.income7dUsd !== null && !Number.isFinite(row.income7dUsd)) throw new Error(`operator-payee-view: ${row.payee} has a non-finite income`);
    if (row.operator && !row.attribution) throw new Error(`operator-payee-view: ${row.payee} names an operator without an attribution`);
  }
  const halowerk = candidate.rows.find((row) => row.operator === "HALOWERK");
  if (!halowerk || halowerk.host_count !== 126 || halowerk.resources_cdp !== 17732) {
    throw new Error("operator-payee-view: the HALOWERK row is not 126 hosts / 17,732 CDP resources");
  }
  if (Math.abs(Number(halowerk.income7dUsd) - 21.00635) > 1e-9) throw new Error("operator-payee-view: the HALOWERK income is not $21.00635");
  return candidate as OperatorPayeeViewRecord;
}

export const OPERATOR_PAYEE_VIEW: OperatorPayeeViewRecord = readOperatorPayeeView();

const count = new Intl.NumberFormat("en-US");
const usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 2 });
const usdExact = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 5 });

export function formatOperatorPayeeCount(value: number): string {
  return count.format(value);
}

export function formatOperatorPayeeUsd(value: number): string {
  return usd.format(value);
}

export function formatOperatorPayeeUsdExact(value: number): string {
  return usdExact.format(value);
}

/** The most frequent income value across host rows — the payee's figure counted once. */
export function incomeOnce(values: readonly (string | number | null | undefined)[]): { income7dUsd: number | null; incomeHostsReporting: number } {
  const counts = new Map<string, number>();
  for (const raw of values) {
    if (raw === null || raw === undefined || raw === "") continue;
    const n = Number(raw);
    if (!Number.isFinite(n)) continue;
    counts.set(String(n), (counts.get(String(n)) ?? 0) + 1);
  }
  const ranked = [...counts.entries()].sort((a, b) => b[1] - a[1] || Number(b[0]) - Number(a[0]));
  return ranked.length === 0 ? { income7dUsd: null, incomeHostsReporting: 0 } : { income7dUsd: Number(ranked[0][0]), incomeHostsReporting: ranked[0][1] };
}

export function operatorPayeeRow(payee: string, record: OperatorPayeeViewRecord = OPERATOR_PAYEE_VIEW): OperatorPayeeRow | null {
  const clean = payee.toLowerCase();
  return record.rows.find((row) => row.payee === clean) ?? null;
}

export function halowerkRow(record: OperatorPayeeViewRecord = OPERATOR_PAYEE_VIEW): OperatorPayeeRow {
  const row = record.rows.find((entry) => entry.operator === "HALOWERK");
  if (!row) throw new Error("operator-payee-view: HALOWERK row is missing");
  return row;
}

export function sharedPayeeRows(record: OperatorPayeeViewRecord = OPERATOR_PAYEE_VIEW): OperatorPayeeRow[] {
  return record.rows;
}

/** The rule printed beside the table: income is counted once, never summed across a payee's hosts. */
export function sharedPayeeIncomeRule(record: OperatorPayeeViewRecord = OPERATOR_PAYEE_VIEW): string {
  return (
    `Income is per payee, not per host: ${formatOperatorPayeeCount(record.rows.length)} payees sit on more than one census host, and each ` +
    `payee's 7-day income is counted once here — never summed across its host rows. The per-host sum is printed only as the ` +
    `overstatement it would be. Hosts and CDP resources are a footprint, not a seller count.`
  );
}

/** The HALOWERK attribution, labelled as an inference from the shared payee plus the operator's own site. */
export function halowerkAttributionSentence(record: OperatorPayeeViewRecord = OPERATOR_PAYEE_VIEW): string {
  const attribution = record.headline.attribution;
  return (
    `${attribution.label} is attributed by the ${attribution.basis}. That is ${attribution.labelled}. ` +
    `The site claims "${attribution.siteClaim}" (the operator's own claim, not our measurement). ${attribution.caveat}`
  );
}

/** Copy guard for surfaces that print the view. */
export function findOperatorPayeeCopyProblems(text: string, label = "surface"): string[] {
  const problems: string[] = [];
  const isCodeOrTestLine = (line: string) => /problems\.push\(|findCopyProblems\(|findOperatorPayeeCopyProblems\(|\bexpect\(|\bit\(|\btest\(|\\\$2,604/.test(line);
  const required: [string, RegExp][] = [
    ["HALOWERK", /HALOWERK/],
    ["126 hosts", /126 hosts/],
    ["17,732", /17,732/],
    ["$21.01", /\$21\.01/],
    ["$2,604.79", /\$2,604\.79/],
    ["one payee, 126 hosts", /one payee,\s*126 hosts/i],
    ["not proof", /not proof/i],
  ];
  for (const [name, pattern] of required) if (!pattern.test(text)) problems.push(`${label}: missing required copy "${name}"`);
  if (!/(shared payee|shared settlement|shared address)/i.test(text)) problems.push(`${label}: does not name the shared-payee rule`);
  if (!/income/i.test(text)) problems.push(`${label}: does not mention income`);
  const lines = text.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (isCodeOrTestLine(line) || (i > 0 && isCodeOrTestLine(lines[i - 1]))) continue;
    const context = `${i > 1 ? lines[i - 2] : ""} ${i > 0 ? lines[i - 1] : ""} ${line}`.replace(/\+/g, "").replace(/\s+/g, " ");
    if (/\b126\s+sellers\b/i.test(line.replace(/not\s+126\s+sellers/gi, ""))) problems.push(`${label}: calls 126 hosts 126 sellers`);
    if (/(proves|proof of)/i.test(line) && /(proves|proof of) (one|a single) (company|legal entity|operator)/i.test(context.replace(/not proof of (one|a single) (company|legal entity|operator)/gi, ""))) {
      problems.push(`${label}: presents a shared wallet as proof of one company`);
    }
    if (line.includes("$2,604.79") && !/(not|never|sum|summed|summing|copies|across|overstates)/i.test(line)) {
      problems.push(`${label}: $2,604.79 appears without saying it is the summed per-host figure, not income`);
    }
  }
  return problems;
}
