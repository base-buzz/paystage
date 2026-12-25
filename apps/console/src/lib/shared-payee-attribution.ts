/**
 * R618 / rows #1670, #1671 — shared-payee transfer-by-transfer attribution, mirrored from
 * `docs/research/r618-shared-payee-attribution-2026-12-18.json` in the ops tree.
 *
 * The 10 shared EVM payees behind the 126 Solana-first hosts cannot be assigned to one host from an
 * inbound USDC transfer. Every transfer's amount is matched against the candidate hosts'
 * recorded-path Base USDC prices (exactly one host = unique, two or more = ambiguous, none =
 * unmatched); for 0x6B0F (agentfuel/fizzl) the hosts' other routes were probed on 2026-12-19 so
 * the record also carries an all-routes classification.
 *
 * A shared-payee total is never one host's volume, and a price match is a necessary condition,
 * not attribution. The 98.95 USDC at 0x6B0F is not x402 at advertised prices.
 */
import generated from "@/lib/shared-payee-attribution.generated.json";

export interface SharedPayeeCandidateHost {
  host: string;
  recorded_path_price_usd: number;
  recorded_path: string | null;
  method: string | null;
  status: number | null;
  price_source: string;
}

export interface SharedPayeeClassCounts {
  transfers7d: number;
  usdc: number;
}

export interface SharedPayeeTransfer {
  hash: string | null;
  from: string;
  to: string;
  block: string | null;
  ts: string | null;
  amount_usdc: number;
  candidate_hosts: string[];
  class: "unique" | "ambiguous" | "unmatched";
  matching_hosts: string[];
  recorded_path: {
    match: "unique" | "ambiguous" | "unmatched";
    matching_hosts: string[];
    matching_prices_usd: number[];
  };
  other_routes: {
    probe_date: string;
    match: "unique" | "ambiguous" | "unmatched";
    matching_hosts: string[];
    matching_prices_usd: number[];
  } | null;
}

export interface SharedPayeeOtherRoutes {
  probe_date: string;
  source: string;
  host_prices_usd: Record<string, number[]>;
  matched: SharedPayeeClassCounts;
  unmatched: SharedPayeeClassCounts;
  unique: SharedPayeeClassCounts;
  ambiguous: SharedPayeeClassCounts;
  unmatched_large: { hash: string | null; from: string; amount_usdc: number; ts: string | null }[];
}

export interface SharedPayeeRecord {
  payee: string;
  label: string;
  shared: true;
  candidate_hosts: SharedPayeeCandidateHost[];
  transfers_count: number;
  transfers_usdc: number;
  recorded_path: {
    unique: SharedPayeeClassCounts;
    ambiguous: SharedPayeeClassCounts;
    unmatched: SharedPayeeClassCounts;
  };
  unique_by_host: Record<string, SharedPayeeClassCounts>;
  other_routes: SharedPayeeOtherRoutes | null;
  transfer_records: SharedPayeeTransfer[];
}

export interface SharedPayeeAttributionRecord {
  schema: string;
  measured_at: string;
  window: {
    capture_at: string | null;
    window: string | null;
    from_block: string | null;
    to_block: string | null;
    usdc_asset: string;
  };
  method: string;
  sources: { file: string; sha256: string }[];
  summary: {
    shared_payees: number;
    active_payees: number;
    zero_transfer_payees: { payee: string; label: string }[];
    transfers7d: number;
    usdc: number;
    recorded_path: {
      unique: SharedPayeeClassCounts;
      ambiguous: SharedPayeeClassCounts;
      unmatched: SharedPayeeClassCounts;
    };
    agentfuel_fizzl_correction: {
      payee: string;
      label: string;
      transfers7d: number;
      usdc: number;
      recorded_path: SharedPayeeRecord["recorded_path"];
      all_routes: {
        probe_date: string;
        matched: SharedPayeeClassCounts;
        unmatched: SharedPayeeClassCounts;
        unique: SharedPayeeClassCounts;
        ambiguous: SharedPayeeClassCounts;
        unmatched_large: { hash: string | null; from: string; amount_usdc: number; ts: string | null }[];
      };
    };
  };
  payees: SharedPayeeRecord[];
}

export const SHARED_PAYEE_ATTRIBUTION = generated as unknown as SharedPayeeAttributionRecord;

export const SHARED_PAYEE_ATTRIBUTION_RULE =
  "A shared payee is paid by transfers whose host is not named on chain. The split below matches each amount against every candidate host's advertised Base USDC price: unique means one candidate host advertises that price, ambiguous means two or more share it, and unmatched means none does. A price match is a necessary condition, not attribution, and a shared-payee total is never shown as one host's volume.";

const COUNT = new Intl.NumberFormat("en-US");

export function formatAttributionCount(value: number): string {
  return COUNT.format(value);
}

/** USDC from the artifact, up to 4 decimals unless the caller names another precision. */
export function formatAttributionUsd(value: number, digits = 4): string {
  return Number(value).toLocaleString("en-US", {
    minimumFractionDigits: 0,
    maximumFractionDigits: digits,
  });
}

export function sharedPayeeFor(address: string, record: SharedPayeeAttributionRecord = SHARED_PAYEE_ATTRIBUTION): SharedPayeeRecord | null {
  const clean = String(address ?? "").trim().toLowerCase();
  if (!clean) return null;
  return record.payees.find((payee) => payee.payee.toLowerCase() === clean) ?? null;
}

export function isSharedPayee(address: string, record: SharedPayeeAttributionRecord = SHARED_PAYEE_ATTRIBUTION): boolean {
  return sharedPayeeFor(address, record) !== null;
}

export function sharedPayeeLabel(payee: SharedPayeeRecord): string {
  const hosts = payee.candidate_hosts.length;
  return `shared payee · ${formatAttributionCount(hosts)} candidate host${hosts === 1 ? "" : "s"}`;
}

export function sharedPayeeHostsSentence(payee: SharedPayeeRecord): string {
  const hosts = payee.candidate_hosts
    .map((host) => `${host.host} ($${formatAttributionUsd(host.recorded_path_price_usd, 6)})`)
    .join(", ");
  return `Candidate hosts (recorded-path price): ${hosts}.`;
}

export function sharedPayeeSplitSentence(payee: SharedPayeeRecord): string {
  const { unique, ambiguous, unmatched } = payee.recorded_path;
  return (
    `${formatAttributionCount(payee.transfers_count)} transfers / ${formatAttributionUsd(payee.transfers_usdc)} USDC: ` +
    `${formatAttributionCount(unique.transfers7d)} / ${formatAttributionUsd(unique.usdc)} unique; ` +
    `${formatAttributionCount(ambiguous.transfers7d)} / ${formatAttributionUsd(ambiguous.usdc)} ambiguous; ` +
    `${formatAttributionCount(unmatched.transfers7d)} / ${formatAttributionUsd(unmatched.usdc)} unmatched.`
  );
}

export function sharedPayeeSummarySentence(record: SharedPayeeAttributionRecord = SHARED_PAYEE_ATTRIBUTION): string {
  const { summary } = record;
  const { unique, ambiguous, unmatched } = summary.recorded_path;
  return (
    `${formatAttributionCount(summary.shared_payees)} shared payees (${formatAttributionCount(summary.active_payees)} active) carry ` +
    `${formatAttributionCount(summary.transfers7d)} transfers / ${formatAttributionUsd(summary.usdc)} USDC: ` +
    `${formatAttributionCount(unique.transfers7d)} / ${formatAttributionUsd(unique.usdc)} unique, ` +
    `${formatAttributionCount(ambiguous.transfers7d)} / ${formatAttributionUsd(ambiguous.usdc)} ambiguous, ` +
    `${formatAttributionCount(unmatched.transfers7d)} / ${formatAttributionUsd(unmatched.usdc)} unmatched. ` +
    "Two payees (bentcrypto, falcon) received nothing in the window."
  );
}

export function uniqueByHostSentence(payee: SharedPayeeRecord): string {
  const entries = Object.entries(payee.unique_by_host);
  if (entries.length === 0) return "none — no transfer matches exactly one candidate host's recorded-path price";
  return entries
    .map(([host, counts]) => `${host} ${formatAttributionCount(counts.transfers7d)} / ${formatAttributionUsd(counts.usdc)}`)
    .join("; ");
}

export function sharedPayeeAllRoutesSentence(payee: SharedPayeeRecord): string | null {
  if (!payee.other_routes) return null;
  const other = payee.other_routes;
  return (
    `All probed routes (${other.probe_date}): ${formatAttributionCount(other.matched.transfers7d)} / ` +
    `${formatAttributionUsd(other.matched.usdc)} matched some advertised price ` +
    `(${formatAttributionCount(other.unique.transfers7d)} / ${formatAttributionUsd(other.unique.usdc)} unique, ` +
    `${formatAttributionCount(other.ambiguous.transfers7d)} / ${formatAttributionUsd(other.ambiguous.usdc)} ambiguous); ` +
    `${formatAttributionCount(other.unmatched.transfers7d)} / ${formatAttributionUsd(other.unmatched.usdc)} unmatched.`
  );
}

/** The 0x6B0F (agentfuel/fizzl) correction: 98.95 USDC is not x402 at advertised prices. */
export function agentfuelCorrectionSentence(record: SharedPayeeAttributionRecord = SHARED_PAYEE_ATTRIBUTION): string {
  const correction = record.summary.agentfuel_fizzl_correction;
  const other = correction.all_routes;
  const large = other.unmatched_large
    .map((t) => (t.amount_usdc === 49 ? `49 self-transfer` : formatAttributionUsd(t.amount_usdc, 6)))
    .join(", ");
  return (
    `The 0x6B0F agentfuel/fizzl shared payee received ${formatAttributionUsd(correction.usdc, 4)} USDC over ` +
    `${formatAttributionCount(correction.transfers7d)} transfers. It is not x402 at advertised prices: on the hosts' ` +
    `recorded paths ${formatAttributionCount(correction.recorded_path.unique.transfers7d)} unique, ` +
    `${formatAttributionCount(correction.recorded_path.ambiguous.transfers7d)} ambiguous and ` +
    `${formatAttributionCount(correction.recorded_path.unmatched.transfers7d)} unmatched; across all probed routes ` +
    `${formatAttributionCount(other.matched.transfers7d)} transfers / ${formatAttributionUsd(other.matched.usdc)} USDC ` +
    `match some advertised price and ${formatAttributionCount(other.unmatched.transfers7d)} transfers / ` +
    `${formatAttributionUsd(other.unmatched.usdc, 2)} USDC match none (${large}, and dust). ` +
    "It is not published as one host's x402 volume."
  );
}

export function sharedPayeeTransferClassLabel(cls: SharedPayeeTransfer["class"]): string {
  if (cls === "unique") return "unique-price match";
  if (cls === "ambiguous") return "ambiguous (shared price)";
  return "unmatched (no advertised price)";
}

/** Pure classifier used by the payee-view fixture test (mirrors ops `classifyTransfer`). */
export function classifySharedPayeeAmount(amountUsd: number, hostPrices: Record<string, number | number[]>): {
  class: "unique" | "ambiguous" | "unmatched";
  matching_hosts: string[];
  matching_prices_usd: number[];
} {
  const toMicros = (value: number) => Math.round(Number(value) * 1e6);
  const matchingHosts: string[] = [];
  const matchingPrices: number[] = [];
  for (const host of Object.keys(hostPrices).sort()) {
    const raw = hostPrices[host];
    const prices = Array.isArray(raw) ? raw : [raw];
    for (const price of prices) {
      if (toMicros(amountUsd) === toMicros(price)) {
        if (!matchingHosts.includes(host)) matchingHosts.push(host);
        if (!matchingPrices.some((p) => toMicros(p) === toMicros(price))) matchingPrices.push(price);
      }
    }
  }
  const cls = matchingHosts.length === 1 ? "unique" : matchingHosts.length > 1 ? "ambiguous" : "unmatched";
  return { class: cls, matching_hosts: matchingHosts, matching_prices_usd: matchingPrices };
}
