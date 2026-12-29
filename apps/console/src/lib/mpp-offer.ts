/**
 * #1623 — the MPP offer class per MPP directory service host.
 *
 * `mpp.dev/api/services` lists MPP services but has no x402 method field, so the only way to say
 * which services offer MPP alone, both, or x402 alone is to probe them. R601 did that on
 * 2026-12-18: every service in the dated directory snapshot was called unauthenticated at one or
 * two paid endpoints, and the response decided the class:
 *
 *   - `mpp-only`     a 402 with `WWW-Authenticate: Payment` and no x402 challenge;
 *   - `both`         an MPP challenge and an x402 challenge;
 *   - `x402-only`    an x402 challenge and no MPP one;
 *   - `unclassified` no payment challenge (a validation error, 404, dead service or network
 *                    error) — unknown, never counted as one of the other three.
 *
 * The committed artefact `mpp-offer.generated.json` is written by `scripts/gen-mpp-offer.mjs`
 * from the probe and the census; this module is the only path from that artefact to the page and
 * to the seller record. Every count printed here comes from the artefact, and the class is per
 * service reported at the service's host, so a host with 42 services is one row of 42 classed
 * services.
 */
import GENERATED from "@/lib/mpp-offer.generated.json";

export const MPP_OFFER_CLASSES = ["mpp-only", "both", "x402-only", "unclassified"] as const;
export type MppOfferClass = (typeof MPP_OFFER_CLASSES)[number];

export interface MppHostRow {
  host: string;
  mpp: MppOfferClass;
  services: string[];
  classes: Record<MppOfferClass, number>;
  census_match: "exact" | "sibling" | "absent";
  service_count: number;
}

export interface MppOfferRecord {
  schema: string;
  at: string;
  probedAt: string | null;
  directory: string;
  census: {
    hosts: number;
    sources: string[];
    exact: string[];
    sibling: number;
    missed: string[];
  };
  total: number;
  hosts: number;
  classes: Record<MppOfferClass, number>;
  host_classes: Record<MppOfferClass, number>;
  host_rows: MppHostRow[];
}

const SCHEMA = "paystage-mpp-offer/v1";
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const count = new Intl.NumberFormat("en-US");

/** Validate the committed record; a malformed class row fails here rather than rendering. */
export function readMppOffer(record: unknown = GENERATED): MppOfferRecord {
  const candidate = record as Partial<MppOfferRecord> | null;
  if (!candidate || typeof candidate !== "object") throw new Error("mpp-offer: the committed record is not an object");
  if (candidate.schema !== SCHEMA) throw new Error(`mpp-offer: schema is "${String(candidate.schema)}", expected ${SCHEMA}`);
  if (!DATE.test(String(candidate.at ?? ""))) throw new Error("mpp-offer: the record has no YYYY-MM-DD date");
  if (!Array.isArray(candidate.host_rows) || candidate.host_rows.length === 0) throw new Error("mpp-offer: host_rows[] is missing or empty");
  const classes = candidate.classes;
  if (!classes || typeof classes !== "object") throw new Error("mpp-offer: classes{} is missing");
  let sum = 0;
  for (const name of MPP_OFFER_CLASSES) {
    const value = classes[name];
    if (!Number.isInteger(value) || (value as number) < 0) throw new Error(`mpp-offer: classes.${name} is not a non-negative integer`);
    sum += value as number;
  }
  if (sum !== candidate.total) throw new Error(`mpp-offer: classes sum ${sum} != total ${String(candidate.total)}`);
  if (candidate.hosts !== candidate.host_rows.length) throw new Error("mpp-offer: hosts != host_rows length");
  const hosts = new Set<string>();
  for (const row of candidate.host_rows) {
    if (!row || typeof row.host !== "string" || row.host !== row.host.toLowerCase()) {
      throw new Error("mpp-offer: a host row has no lower-cased host");
    }
    if (hosts.has(row.host)) throw new Error(`mpp-offer: duplicate host row ${row.host}`);
    hosts.add(row.host);
    if (!MPP_OFFER_CLASSES.includes(row.mpp)) throw new Error(`mpp-offer: ${row.host} has unknown class ${String(row.mpp)}`);
    if (!["exact", "sibling", "absent"].includes(row.census_match)) {
      throw new Error(`mpp-offer: ${row.host} has unknown census_match ${String(row.census_match)}`);
    }
    if (!Array.isArray(row.services) || row.services.length === 0) throw new Error(`mpp-offer: ${row.host} lists no services`);
  }
  const missed = candidate.census?.missed;
  if (!Array.isArray(missed) || missed.length === 0) throw new Error("mpp-offer: census.missed[] is missing or empty");
  for (const domain of missed) {
    if (new Set(missed).size !== missed.length) throw new Error("mpp-offer: census.missed has a duplicate");
    const row = candidate.host_rows.find((entry) => entry.host === domain);
    if (!row) throw new Error(`mpp-offer: census.missed names ${String(domain)}, which is not a host row`);
    if (row.census_match !== "absent") throw new Error(`mpp-offer: census.missed names ${domain}, which is not absent from the census`);
  }
  return candidate as MppOfferRecord;
}

export const MPP_OFFER: MppOfferRecord = readMppOffer();

/** `54` — a count formatted in one place. */
export function formatMppCount(value: number): string {
  return count.format(value);
}

/** The class counts in the published order, as `[{ class, count }]`. */
export function mppClassCounts(record: MppOfferRecord = MPP_OFFER): { name: MppOfferClass; count: number }[] {
  return MPP_OFFER_CLASSES.map((name) => ({ name, count: record.classes[name] }));
}

/** `54 mpp-only · 15 both · 1 x402-only · 73 unclassified of 143 services (probe 2026-12-18, 102 hosts)`. */
export function mppSplitSentence(record: MppOfferRecord = MPP_OFFER): string {
  const parts = mppClassCounts(record).map(({ name, count: value }) => `${formatMppCount(value)} ${name}`);
  return `${parts.join(" · ")} of ${formatMppCount(record.total)} services on ${formatMppCount(record.hosts)} hosts (probe ${record.at})`;
}

/**
 * The boundary beside the split: a class is what the service answered to an unauthenticated
 * probe, not a verdict on the service, and `unclassified` is unknown rather than a fourth market.
 */
export function mppBoundarySentence(): string {
  return (
    "An offer class is what the service answered to an unauthenticated probe, not a verdict on the service: " +
    "mpp-only is an MPP payment challenge with no x402 one, both is both, x402-only is x402 alone, and unclassified " +
    "is no payment challenge seen at the probed endpoint — unknown, not a fourth market."
  );
}

/** The census sentence: the exact host, the siblings, and the named hosts the census does not hold. */
export function mppCensusSentence(record: MppOfferRecord = MPP_OFFER): string {
  const exact = record.census.exact;
  return (
    `Census match (exact host, then registrable domain) over the ${formatMppCount(record.classes["mpp-only"])} mpp-only services: ` +
    `${formatMppCount(exact.length)} exact host${exact.length === 1 ? "" : "s"}${exact.length > 0 ? ` (${exact.join(", ")})` : ""}, ` +
    `${formatMppCount(record.census.sibling)} share a registrable domain with a census host, and ` +
    `${formatMppCount(record.census.missed.length)} sit on domains the census does not hold: ${record.census.missed.join(", ")}. ` +
    "The census is x402-only, so those hosts belong to the MPP class and are not part of the x402 host count."
  );
}

/** A seller host's MPP class, by exact host: null when the MPP directory does not list that host. */
export function mppForHost(host: string, record: MppOfferRecord = MPP_OFFER): MppOfferClass | null {
  const clean = typeof host === "string" ? host.trim().toLowerCase() : "";
  if (!clean) return null;
  return record.host_rows.find((row) => row.host === clean)?.mpp ?? null;
}

/** The MPP host rows on one registrable domain, for a seller page that wants its neighbours. */
export function mppRowsForDomain(host: string, record: MppOfferRecord = MPP_OFFER): MppHostRow[] {
  const clean = typeof host === "string" ? host.trim().toLowerCase() : "";
  if (!clean) return [];
  const domain = registrableDomain(clean);
  return record.host_rows.filter((row) => registrableDomain(row.host) === domain);
}

/** The registrable domain, with the census's multi-tenant rule (the same rule the derivation uses). */
export function registrableDomain(host: string): string {
  const clean = typeof host === "string" ? host.trim().toLowerCase().replace(/\.$/, "") : "";
  if (!clean) return "";
  const multiTenant = ["workers.dev", "pages.dev", "vercel.app", "netlify.app", "fly.dev", "github.io", "web.app", "mcp.so"];
  const suffix = multiTenant.find((entry) => clean === entry || clean.endsWith(`.${entry}`));
  if (suffix) {
    const head = clean.slice(0, -(suffix.length + 1));
    return head ? `${head}.${suffix}` : clean;
  }
  const parts = clean.split(".");
  if (parts.length <= 2) return clean;
  return parts.slice(-2).join(".");
}

/** `mpp-only` → `MPP only`, for a chip beside a seller. */
export function mppClassLabel(name: MppOfferClass | null): string {
  if (name === null) return "not in the MPP directory";
  return name === "mpp-only" ? "MPP only" : name === "both" ? "MPP + x402" : name === "x402-only" ? "x402 only" : "MPP unclassified";
}
