/**
 * **Reported and organic, side by side (#671).**
 *
 * The market figure answers "how much USDC moved to seller payout addresses". It does not answer "how much of that
 * was a buyer paying a seller", because a facilitator settles many sellers' payments through wallets it controls.
 * Read as a seller, that wallet is aggregated throughput: the buyer paid someone else, and the facilitator moved the
 * money. One figure invites the misreading; two figures name it.
 *
 * The rule is exactly one subtraction:
 *
 *     organic = reported − settlements to excluded facilitator settlement addresses
 *
 * It is deliberately **not** x402stats' full organic filter. Their filter also drops sellers below $100, wallets with
 * fewer than three buyers and average payments under $0.001; those need per-seller buyer data this capture does not
 * carry, and applying them here would be a second correction nobody stated. The page says which subtraction it made.
 *
 * The exclusion list is data, not code: `data/exclusions/facilitator-addresses.json`. It is versioned, and every entry
 * must carry the address (EVM or Solana), the operator, the chain, the source URL that says the address belongs to that
 * operator, and the date that URL was read. `exclusionProblems` is the schema check; a test calls it with a missing
 * source and a missing date.
 *
 * Pure apart from the two committed captures it reads. No network, no clock, no React.
 */

import exclusionFile from "../../../../data/exclusions/facilitator-addresses.json";
import { MARKET } from "@/lib/listings";
import observatory from "@/lib/market-observatory.generated.json";
import watchlist from "@/lib/payto-watchlist.generated.json";

/** The committed exclusion list, and the only address set the ranking and the organic figure may use. */
export interface FacilitatorExclusionEntry {
  address: string;
  operator: string;
  /** CAIP-2 chain id, or a list when one address is recorded on several chains. */
  chain: string | string[];
  source: string;
  /** x402-list's recorded origin for the address, when the source is x402-list. */
  sourceOrigin?: string;
  readOn: string;
  /** A second public page that names the same address, when one exists. Never a substitute for `source`. */
  alsoCitedBy?: string;
  /**
   * Measured on chain (#1777): `live` when the address holds gas and submitted transfers in the
   * sample, `idle` when it holds ~1e-8 ETH and submitted none. Absent on an operator we did not
   * measure. An `idle` address stays on the map on purpose: a settlement it sent months ago must
   * still attribute, and dropping it would move that money into the unattributed remainder.
   */
  activity?: "live" | "idle";
  /** The date `activity` was measured. Never inferred from `readOn`, which dates the address source. */
  observedOn?: string;
  /** The measurement behind `activity`, in one sentence. */
  activityBasis?: string;
}

export interface FacilitatorExclusionFile {
  schema: string;
  version: number;
  readOn: string;
  /** The date the `activity` marks in `entries` were measured, when any are present. */
  activityCheckedOn?: string;
  methodology: string;
  checked: {
    facilitators: string[];
    publishedSettlerAddresses: number;
    attributed: number;
    unattributed: number;
    note?: string;
  };
  entries: FacilitatorExclusionEntry[];
}

export const EXCLUSIONS = exclusionFile as FacilitatorExclusionFile;

const EVM_ADDRESS = /^0x[a-fA-F0-9]{40}$/;
const SOLANA_ADDRESS = /^[1-9A-HJ-NP-Za-km-z]{32,48}$/;
const CAIP2 = /^[a-z0-9-]+:[0-9a-zA-Z]{1,64}$/;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const HTTP = /^https?:\/\//;

/** Addresses are compared lower-cased: EIP-55 checksumming is presentation, not identity. */
export function normalizeAddress(address: string): string {
  return address.trim().toLowerCase();
}

/**
 * The schema the file must satisfy. Returns a list of human-readable problems; an empty list means publishable.
 * The negative cases this exists for are an address with no source and an entry with no read date — an unsourced
 * address is a guess wearing a checksum, and an undated one cannot be re-checked.
 */
export function exclusionProblems(file: unknown): string[] {
  const problems: string[] = [];
  if (file === null || typeof file !== "object") return ["the exclusion file is not an object"];
  const candidate = file as Partial<FacilitatorExclusionFile>;

  if (candidate.schema !== "paystage-facilitator-exclusions/v1") problems.push("`schema` is not paystage-facilitator-exclusions/v1");
  if (typeof candidate.version !== "number" || !Number.isInteger(candidate.version) || candidate.version < 1) {
    problems.push("`version` is not a positive integer");
  }
  if (typeof candidate.readOn !== "string" || !ISO_DATE.test(candidate.readOn)) problems.push("`readOn` is not a YYYY-MM-DD date");
  if (!Array.isArray(candidate.entries)) return [...problems, "`entries` is not an array"];
  if (candidate.entries.length === 0) problems.push("`entries` is empty");

  const seen = new Set<string>();
  for (const [index, entry] of candidate.entries.entries()) {
    const at = `entries[${index}]`;
    if (entry === null || typeof entry !== "object") {
      problems.push(`${at} is not an object`);
      continue;
    }
    const e = entry as Partial<FacilitatorExclusionEntry>;
    if (typeof e.address !== "string" || !(EVM_ADDRESS.test(e.address.trim()) || SOLANA_ADDRESS.test(e.address.trim()))) {
      problems.push(`${at} has no valid EVM or Solana address`);
    } else {
      const address = normalizeAddress(e.address);
      if (seen.has(address)) problems.push(`${at} repeats address ${address}`);
      seen.add(address);
    }
    if (typeof e.operator !== "string" || e.operator.trim().length === 0) problems.push(`${at} has no operator`);
    const chains = Array.isArray(e.chain) ? e.chain : typeof e.chain === "string" ? [e.chain] : [];
    if (chains.length === 0) problems.push(`${at} has no chain`);
    for (const chain of chains) {
      if (typeof chain !== "string" || !CAIP2.test(chain)) problems.push(`${at} has an invalid chain`);
    }
    if (typeof e.source !== "string" || !HTTP.test(e.source)) problems.push(`${at} has no http(s) source URL`);
    if (typeof e.readOn !== "string" || !ISO_DATE.test(e.readOn)) problems.push(`${at} has no YYYY-MM-DD read date`);
    if (e.alsoCitedBy !== undefined && (typeof e.alsoCitedBy !== "string" || !HTTP.test(e.alsoCitedBy))) {
      problems.push(`${at} has an \`alsoCitedBy\` that is not an http(s) URL`);
    }
    if (e.activity !== undefined) {
      if (e.activity !== "live" && e.activity !== "idle") problems.push(`${at} has an \`activity\` outside live/idle`);
      if (typeof e.observedOn !== "string" || !ISO_DATE.test(e.observedOn)) {
        problems.push(`${at} carries an \`activity\` with no YYYY-MM-DD \`observedOn\``);
      }
      if (typeof e.activityBasis !== "string" || e.activityBasis.trim().length === 0) {
        problems.push(`${at} carries an \`activity\` with no basis`);
      }
    }
  }

  if (candidate.activityCheckedOn !== undefined && (typeof candidate.activityCheckedOn !== "string" || !ISO_DATE.test(candidate.activityCheckedOn))) {
    problems.push("`activityCheckedOn` is not a YYYY-MM-DD date");
  }

  if (candidate.checked !== undefined) {
    if (typeof candidate.checked.publishedSettlerAddresses !== "number") problems.push("`checked.publishedSettlerAddresses` is not a number");
    if (typeof candidate.checked.attributed !== "number") problems.push("`checked.attributed` is not a number");
    if (typeof candidate.checked.unattributed !== "number") problems.push("`checked.unattributed` is not a number");
  }

  return problems;
}

const VALID_EXCLUSIONS = exclusionProblems(EXCLUSIONS);
if (VALID_EXCLUSIONS.length > 0) {
  throw new Error(`facilitator exclusion file is invalid: ${VALID_EXCLUSIONS.join("; ")}`);
}

/** The address set the ranking filter uses. Lower-cased once, at import. */
export const EXCLUDED_ADDRESSES: ReadonlySet<string> = new Set(EXCLUSIONS.entries.map((entry) => normalizeAddress(entry.address)));
export const EXCLUDED_OPERATORS: readonly string[] = [...new Set(EXCLUSIONS.entries.map((entry) => entry.operator))];

/** The measured activity of each settler address, lower-cased, for a surface that lists addresses (#1777). */
export const SETTLER_ACTIVITY_BY_ADDRESS: ReadonlyMap<string, "live" | "idle"> = new Map(
  EXCLUSIONS.entries.flatMap((entry) => (entry.activity ? ([[normalizeAddress(entry.address), entry.activity]] as const) : [])),
);

/**
 * How many entries carry each measured `activity`, per operator (#1777). The map keeps an idle
 * settler so old settlements attribute; this is the count that says which ones still send, so the
 * published copy can name the live set instead of implying all of them are equally active.
 */
export function settlerActivityCounts(
  file: FacilitatorExclusionFile = EXCLUSIONS,
): Array<{ operator: string; live: number; idle: number; unmeasured: number; checkedOn: string | null }> {
  const byOperator = new Map<string, { live: number; idle: number; unmeasured: number }>();
  for (const entry of file.entries) {
    const row = byOperator.get(entry.operator) ?? { live: 0, idle: 0, unmeasured: 0 };
    if (entry.activity === "live") row.live += 1;
    else if (entry.activity === "idle") row.idle += 1;
    else row.unmeasured += 1;
    byOperator.set(entry.operator, row);
  }
  return [...byOperator.entries()].map(([operator, row]) => ({ operator, ...row, checkedOn: file.activityCheckedOn ?? null }));
}

/** The two labels the page renders. One place, so the label and the rule cannot drift. */
export const REPORTED_LABEL = "reported";
export const ORGANIC_LABEL = "organic";

export const REPORTED_DEFINITION =
  "USDC transfers to seller payout addresses in the window, source-reported, chain undocumented with no per-chain split - the source's own sentence for its 7-day income figure is \"income is all USDC received by its payout address on Base, whatever the source\"; transfers7d's event and chain are not documented and the unread chains are Ethereum, eip155:5042, eip155:4663 and Solana. The x402 Observatory attributed income after its outlier rule: a provider reporting more than 100x the median of the top-20 population is excluded. It is not HTTP calls and not invoices.";
export const ORGANIC_DEFINITION =
  "reported minus settlements to the facilitator settlement addresses on the exclusion list. It removes facilitated throughput, not sellers who use a facilitator.";

/**
 * A window in seconds as the display label. The snapshot carries the number beside its label, and the page
 * formats the number — it never recovers days from the label ("6 hours" used to become six days at #1059).
 */
export function formatWindowSeconds(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return "window unknown";
  if (seconds % 86_400 === 0) return `${seconds / 86_400} day${seconds === 86_400 ? "" : "s"}`;
  if (seconds % 3_600 === 0) return `${seconds / 3_600} hour${seconds === 3_600 ? "" : "s"}`;
  if (seconds % 60 === 0) return `${seconds / 60} minute${seconds === 60 ? "" : "s"}`;
  return `${seconds} second${seconds === 1 ? "" : "s"}`;
}

/** What the capture can and cannot support. Printed beside the figures rather than kept in a comment. */
export interface OrganicCoverage {
  /** Entries in the exclusion list. */
  addresses: number;
  operators: number;
  /** Of those, how many appear as a payee in the committed capture. */
  presentInCapture: number;
  /** Of those, how many cannot be removed because the capture carries no address/income row for them. */
  notRemovable: number;
  /** Providers in the observatory capture. */
  providersInCapture: number;
  /** Providers whose payout address this repository holds — the only ones a subtraction can identify. */
  providersWithAddress: number;
  /** True when at least one excluded address was found and subtracted. */
  removedAnything: boolean;
}

export interface RemovedAddress {
  address: string;
  operator: string;
  /** Income attributed to the address in the capture, in USD. Zero when the address is absent. */
  incomeUsd: number;
  /** True when the capture knows the address as a seller payee; false means the address was not removable here. */
  present: boolean;
  /** The host whose income was used. Null when the address is absent. */
  host: string | null;
}

export interface OrganicFigures {
  windowSeconds: number;
  reportedUsd: number;
  /** `reported − removed`, never below zero. */
  organicUsd: number;
  removedUsd: number;
  removed: RemovedAddress[];
  coverage: OrganicCoverage;
  exclusionList: { path: string; version: number; readOn: string };
}

/**
 * Income per payout address **from the committed capture only**.
 *
 * The capture publishes per-provider income and a separate address→host index (the pay-to watchlist). Where one
 * address appears on several host records, the largest single-record income is used, not the sum: the observatory
 * credits a payout address once, and duplicate host records repeat the same figure. Summing them would invent income.
 *
 * This is a best-effort map, not a complete one: it covers the providers whose address this repository holds. The
 * coverage object says how many that is, and the page says the rest were not removable.
 */
export function incomeByAddressFromCapture(): Map<string, { incomeUsd: number; host: string }> {
  const incomeByHost = new Map<string, number>();
  for (const listing of MARKET.listings) {
    if (typeof listing.income7dUsd === "number" && Number.isFinite(listing.income7dUsd)) {
      incomeByHost.set(listing.host.trim().toLowerCase(), listing.income7dUsd);
    }
  }

  const byAddress = new Map<string, { incomeUsd: number; host: string }>();
  for (const row of (watchlist as { addresses?: { payTo?: string; host?: string; hosts?: string[] }[] }).addresses ?? []) {
    if (typeof row.payTo !== "string" || !EVM_ADDRESS.test(row.payTo.trim())) continue;
    const hosts = Array.isArray(row.hosts) && row.hosts.length > 0 ? row.hosts : row.host ? [row.host] : [];
    let best: { incomeUsd: number; host: string } | null = null;
    for (const host of hosts) {
      const incomeUsd = incomeByHost.get(host.trim().toLowerCase());
      if (incomeUsd === undefined) continue;
      if (best === null || incomeUsd > best.incomeUsd) best = { incomeUsd, host: host.trim().toLowerCase() };
    }
    if (best !== null) byAddress.set(normalizeAddress(row.payTo), best);
  }
  return byAddress;
}

/** The capture's provider count, read from the same committed observatory row the page publishes. */
export const PROVIDERS_IN_CAPTURE = (observatory as { providers: number }).providers;
/** Providers whose payout address this repository holds — the watchlist's own coverage count, not a guess. */
export const PROVIDERS_WITH_ADDRESS = (watchlist as { coverage?: { addresses?: number } }).coverage?.addresses ?? 0;
/** Host records those addresses cover; one address can serve several hosts. */
export const HOSTS_WITH_ADDRESS = (watchlist as { coverage?: { matchedHosts?: number } }).coverage?.matchedHosts ?? 0;

/**
 * The one subtraction. Pure and parameterised so a test can hand it a fixture and the panel can hand it the committed
 * capture: `reported − Σ income(address)` for every address on the list.
 *
 * An address with no address→income row is kept in `removed` with `present: false` and `incomeUsd: 0`, so the page can
 * say exactly which addresses were not removable instead of quietly disappearing them.
 */
export function computeOrganic(params: {
  reportedUsd: number;
  windowSeconds: number;
  entries?: readonly FacilitatorExclusionEntry[];
  incomeByAddress?: ReadonlyMap<string, number | { incomeUsd: number; host: string }>;
}): OrganicFigures {
  const entries = params.entries ?? EXCLUSIONS.entries;
  const income = params.incomeByAddress ?? incomeByAddressFromCapture();
  const removed: RemovedAddress[] = [];
  let removedUsd = 0;

  for (const entry of entries) {
    const key = normalizeAddress(entry.address);
    const raw = income.get(key);
    const found = raw === undefined ? null : typeof raw === "number" ? { incomeUsd: raw, host: null } : raw;
    const incomeUsd = found === null ? 0 : found.incomeUsd;
    const present = found !== null && incomeUsd > 0;
    if (present) removedUsd += incomeUsd;
    removed.push({
      address: key,
      operator: entry.operator,
      incomeUsd,
      present,
      host: found?.host ?? null,
    });
  }

  const reportedUsd = Math.max(0, params.reportedUsd);
  /** Organic can never exceed reported: the subtraction is from the same population, never an addition. */
  const organicUsd = Math.max(0, reportedUsd - removedUsd);

  return {
    windowSeconds: params.windowSeconds,
    reportedUsd,
    organicUsd,
    removedUsd,
    removed,
    coverage: {
      addresses: entries.length,
      operators: new Set(entries.map((entry) => entry.operator)).size,
      presentInCapture: removed.filter((row) => row.present).length,
      notRemovable: removed.filter((row) => !row.present).length,
      providersInCapture: PROVIDERS_IN_CAPTURE,
      providersWithAddress: PROVIDERS_WITH_ADDRESS,
      removedAnything: presentCount(removed) > 0,
    },
    exclusionList: { path: "data/exclusions/facilitator-addresses.json", version: EXCLUSIONS.version, readOn: EXCLUSIONS.readOn },
  };
}

function presentCount(rows: readonly RemovedAddress[]): number {
  return rows.reduce((count, row) => count + (row.present ? 1 : 0), 0);
}

/** The committed capture's organic block. Reported is the observatory's counted income; nothing is fetched. */
export function organicForCommittedCapture(reportedUsd: number, windowSeconds: number): OrganicFigures {
  return computeOrganic({ reportedUsd, windowSeconds });
}

/** A compact, reader-facing list of the addresses and whether this capture could remove them. */
export function describeExclusions(figures: OrganicFigures): string {
  return figures.removed
    .map((row) => `${row.address} (${row.operator}): ${row.present ? `removed $${row.incomeUsd.toLocaleString("en-US")}` : "not present as a payee in this capture"}`)
    .join("; ");
}
