/**
 * Operator / cluster labels for 402board payees (#1658).
 *
 * The board counts sellers by **distinct payee**, not by host listing. The x402-v2-mint fleet is
 * one payee (`0xc22f9C…`) and one operator, Grokzilla (`grokzilla.shop` / `x402-micro-pay.com`):
 * 84 host listings in the 2026-12-14 sweep, 81 in the 2026-12-15 census, 80 in the 2026-12-18
 * manifest survey — one seller, not 80 sellers. The three sweep-only mint hosts are live and not
 * yet in the census/manifests (#1659); they are host listings on the same payee, not more sellers.
 *
 * The snapshot is generated from the ops artifact `docs/state/operator-labels-2026-12-18.json`;
 * nothing here reads the network or re-derives a count from memory.
 */
import snapshot from "@/lib/operator-labels.generated.json";
import fleetSnapshot from "@/lib/operator-labels-fleets.generated.json";

export interface OperatorClusterSet {
  label: string;
  date: string;
  source: string;
  total: number;
  mint: number;
  grokzilla: number;
  hosts: string[];
}

export interface OperatorClusterCounting {
  unit: string;
  sellerByPayee: number;
  hostListings: number;
  manifestHostNames: number;
  notSellers: string;
  note: string;
}

export interface OperatorCluster {
  payee: string;
  operator: string;
  sites: string[];
  label: string;
  sellerCount: number;
  hostListings: number;
  hosts: string[];
  counting: OperatorClusterCounting;
  sets: {
    sweep1214: OperatorClusterSet;
    census1215: OperatorClusterSet;
    manifests1218: OperatorClusterSet;
  };
  sweepOnly: { host: string; priceUsd?: number | null; liveNote?: string | null }[];
  evidence: string[];
}

export interface OperatorLabelsSnapshot {
  schema: string;
  row: number;
  date: string;
  measuredAt: string;
  definition: string;
  clusters: OperatorCluster[];
}

export const OPERATOR_LABELS = snapshot as unknown as OperatorLabelsSnapshot;

/** #1683 — the other 19 Vercel payee fleets: 19 sellers / 63 host listings, not 63 sellers. */
export interface OperatorFleetShapes {
  resources?: number;
  services?: number;
  "no-manifest"?: number;
  "402"?: number;
  [key: string]: number | undefined;
}

export interface OperatorFleet {
  payee: string;
  label?: string;
  hosts: string[];
  hostListings: number;
  sellerCount: number;
  shapes: OperatorFleetShapes;
  shapeKind: string;
  shape: string;
  servicesEach?: number;
  paymentStatus?: string;
  examples?: string[];
}

export interface OperatorFleetsSnapshot {
  schema: string;
  row: number;
  date: string;
  measuredAt: string;
  definition: string;
  source: {
    r627?: { path?: string; at?: string; date?: string };
    sweep1214?: { path?: string; at?: string; date?: string };
    sweep1219?: { path?: string; at?: string; date?: string; checkedHosts?: number; missingHosts?: string[] };
    [key: string]: unknown;
  };
  totals: {
    fleets: number;
    sellers: number;
    hostListings: number;
    shapes: OperatorFleetShapes;
  };
  counting: {
    unit: string;
    sellerByPayee: number;
    fleets: number;
    sellers: number;
    hostListings: number;
    censusOperatorTenants: number;
    note: string;
  };
  fleets: OperatorFleet[];
}

export const OPERATOR_FLEETS = fleetSnapshot as unknown as OperatorFleetsSnapshot;

export interface PayeeHostListing {
  host: string;
  payee: string;
}

export interface PayeeClusterSummary {
  payee: string;
  sellerCount: 1;
  hostListings: number;
  hosts: string[];
}

export interface PayeeClusterRollup {
  sellerCount: number;
  hostListings: number;
  clusters: PayeeClusterSummary[];
}

const COUNT = new Intl.NumberFormat("en-US");

export function formatOperatorCount(value: number): string {
  return COUNT.format(value);
}

export function normalisePayee(payee: string): string {
  const clean = String(payee ?? "").trim();
  return clean.toLowerCase().startsWith("0x") ? clean.toLowerCase() : clean;
}

export function operatorClusterForPayee(payee: string): OperatorCluster | null {
  const target = normalisePayee(payee);
  return OPERATOR_LABELS.clusters.find((cluster) => normalisePayee(cluster.payee) === target) ?? null;
}

/** "Grokzilla (grokzilla.shop / x402-micro-pay.com)". */
export function operatorClusterLabel(cluster: OperatorCluster): string {
  if (cluster.label) return cluster.label;
  const sites = cluster.sites ?? [];
  return sites.length > 0 ? `${cluster.operator} (${sites.join(" / ")})` : cluster.operator;
}

export interface CountableFleet {
  hostListings?: number;
  hosts?: readonly string[];
  sellerCount?: number;
}

/** "84 hosts / 1 seller" — host listings and distinct-payee sellers are different units. */
export function fleetCountSentence(fleet: CountableFleet): string {
  const hosts = fleet.hostListings ?? fleet.hosts?.length ?? 0;
  const sellers = fleet.sellerCount ?? 1;
  return `${formatOperatorCount(hosts)} hosts / ${sellers} seller${sellers === 1 ? "" : "s"}`;
}

export function shortPayee(payee: string): string {
  const text = String(payee ?? "");
  if (text.toLowerCase().startsWith("0x") && text.length > 12) return `${text.slice(0, 10)}…`;
  if (text.length > 16) return `${text.slice(0, 8)}…${text.slice(-4)}`;
  return text;
}

/** Display label for a fleet: a fixture label, else the short payee + "fleet". */
export function fleetLabel(fleet: Pick<OperatorFleet, "label" | "payee">): string {
  if (fleet.label) return fleet.label;
  return `${shortPayee(fleet.payee)} fleet`;
}

/** Host-listing counts and distinct-payee sellers are different units. */
export function fleetNotSellersSentence(fleet: CountableFleet): string {
  const hosts = fleet.hostListings ?? fleet.hosts?.length ?? 0;
  const sellers = fleet.sellerCount ?? 1;
  return `${formatOperatorCount(hosts)} host listings on one payee — ${sellers} seller${sellers === 1 ? "" : "s"} by distinct payee, not ${formatOperatorCount(hosts)} sellers.`;
}

/**
 * The wrong unit, refused: a fleet with more than one host can never carry its host count as its
 * seller count. Returns one problem per fleet that does, so a fixture built from N hosts and
 * "sellerCount: N" fails instead of rendering as N sellers.
 */
export function fleetCountingProblems(fleets: readonly CountableFleet[]): string[] {
  const problems: string[] = [];
  for (const fleet of fleets) {
    const hosts = fleet.hostListings ?? fleet.hosts?.length ?? 0;
    const sellers = fleet.sellerCount ?? 1;
    if (hosts > 1 && hosts === sellers) {
      problems.push(`${hosts} hosts shown as ${sellers} seller${sellers === 1 ? "" : "s"} — a host listing is not a seller`);
    }
  }
  return problems;
}

export function fleetTotalSentence(totals: OperatorFleetsSnapshot["totals"]): string {
  const sellers = totals.sellers ?? totals.fleets;
  return `${formatOperatorCount(sellers)} sellers / ${formatOperatorCount(totals.hostListings)} host listings across ${formatOperatorCount(totals.fleets)} payee fleets — not ${formatOperatorCount(totals.hostListings)} sellers.`;
}

export function operatorFleetForPayee(payee: string): OperatorFleet | null {
  const target = normalisePayee(payee);
  return OPERATOR_FLEETS.fleets.find((fleet) => normalisePayee(fleet.payee) === target) ?? null;
}

/** The three dated set sizes: sweep 84 · census 81 · manifests 80. */
export function operatorSetEntries(cluster: OperatorCluster) {
  const keys: ("sweep1214" | "census1215" | "manifests1218")[] = ["sweep1214", "census1215", "manifests1218"];
  return keys
    .map((key) => {
      const set = cluster.sets?.[key];
      if (!set) return null;
      const parts = [`${formatOperatorCount(set.mint)} x402-v2-mint-*`];
      if (set.grokzilla > 0) parts.push("grokzilla.shop");
      return {
        key,
        label: set.label,
        date: set.date,
        total: set.total,
        breakdown: parts.join(" + "),
        text: `${set.label} ${formatOperatorCount(set.total)} hosts (${parts.join(" + ")})`,
      };
    })
    .filter((entry): entry is NonNullable<typeof entry> => entry !== null);
}

/** The explicit refusal of the wrong unit: the hosts are not "80 sellers". */
export function notSellersSentence(cluster: OperatorCluster): string {
  const hosts = cluster.hostListings ?? cluster.hosts.length;
  const manifestHosts = cluster.sets?.manifests1218?.total ?? cluster.counting?.manifestHostNames ?? 0;
  return (
    `${formatOperatorCount(hosts)} host listings on one payee — 1 seller by distinct payee, not ${manifestHosts} sellers. ` +
    `The ${manifestHosts} manifest hosts are ${manifestHosts} host listings, not ${manifestHosts} sellers.`
  );
}

/**
 * Group host listings by payee. The seller count is the number of distinct payees; the host
 * listings stay as N rows under that one seller. Three hosts on one payee => 1 seller, 3 host
 * listings.
 */
export function summarisePayeeClusters(listings: readonly PayeeHostListing[]): PayeeClusterRollup {
  if (!Array.isArray(listings)) throw new Error("listings is not an array");
  const byPayee = new Map<string, { payee: string; hosts: Set<string>; hostListings: number }>();
  let total = 0;
  for (const listing of listings) {
    const host = String(listing?.host ?? "").trim();
    const payee = normalisePayee(listing?.payee);
    if (!host || !payee) continue;
    total += 1;
    const entry = byPayee.get(payee) ?? { payee, hosts: new Set<string>(), hostListings: 0 };
    entry.hosts.add(host);
    entry.hostListings += 1;
    byPayee.set(payee, entry);
  }
  const clusters: PayeeClusterSummary[] = [...byPayee.values()]
    .map((entry) => ({
      payee: entry.payee,
      sellerCount: 1 as const,
      hostListings: entry.hostListings,
      hosts: [...entry.hosts].sort(),
    }))
    .sort((a, b) => b.hostListings - a.hostListings || a.payee.localeCompare(b.payee));
  return { sellerCount: clusters.length, hostListings: total, clusters };
}
