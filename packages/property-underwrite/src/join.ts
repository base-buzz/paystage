/**
 * The cross-county join: given a query (an address, a parcel id, an owner name, or a combination), find
 * every normalised record that is the same property or the same owner, across all five sources.
 *
 * The match bands are explicit and ordered, and each result says which one it matched on:
 *   - `parcel`   — the same parcel/APN/PIN, exact after digit normalisation (strongest);
 *   - `address`  — the same normalised address key;
 *   - `owner`    — the same owner key.
 *
 * A record is only returned once, and its `matchedOn` lists every band that matched, so a result that
 * matches on both address and owner is distinguishable from one that matches only on a common name.
 *
 * **A name is not an identity.** `owner` matches are the weakest band and the answer says so: `JOHN
 * SMITH` in Baton Rouge and `JOHN SMITH` in Albany are almost certainly different people. The join
 * returns them because a lender's question ("who else with this name owns property") wants the wide
 * set, and the band is the warning.
 */

import { addressKey, ownerKey, ownerKeys } from "./normalise.js";
import type { PropertyRecord } from "./types.js";

export type MatchBand = "parcel" | "address" | "owner";

/** How many records one query may return before it refuses, and why the cap exists. */
export const MAX_MATCHES = 200;

export interface PropertyQuery {
  /** A street address as a human writes it (`123 Main St, Albany NY` is fine: the city is ignored). */
  address?: string;
  /** A parcel id/APN/PIN, with or without punctuation. */
  parcelId?: string;
  /** An owner name as a human writes it. */
  owner?: string;
}

export interface JoinedRecord {
  record: PropertyRecord;
  matchedOn: MatchBand[];
}

export interface JoinResult {
  query: { address: string | null; parcel: string | null; owner: string | null };
  matches: JoinedRecord[];
  /** True when the match set was cut at MAX_MATCHES; the caller should narrow the query. */
  truncated: boolean;
  /** Per-source counts of what was searched, so "0 matches" can be told from "0 records". */
  searched: Record<string, number>;
  caveat: string;
}

export const JOIN_CAVEAT =
  "Owner matches are name equality, not identity: the same name in two counties is usually two people. " +
  "Address matches depend on each county's own spelling, normalised by this product; a unit number is part of the key. " +
  "A parcel match is the only band that is an identity claim from the source itself.";

/** Digits and letters only, upper-case: `39095-1002047` and `390951002047` are one parcel id. */
export function parcelKey(value: string | null | undefined): string | null {
  const text = String(value ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  return text.length === 0 ? null : text;
}

/** The query as normalised keys. A query with no usable key is an error at the route, not an empty answer. */
export function normaliseQuery(query: PropertyQuery): {
  address: string | null;
  parcel: string | null;
  owner: string | null;
  empty: boolean;
} {
  const address = addressKey(query.address);
  const parcel = parcelKey(query.parcelId);
  const owner = ownerKey(query.owner);
  return { address, parcel, owner, empty: address === null && parcel === null && owner === null };
}

/**
 * Join the records against one query.
 *
 * `records` is every normalised record the deployment holds for the queried sources. The function is
 * linear in that list and does not index: at this product's scale the caller (the hosted route) filters
 * by the query's first key before calling, and the full scan stays a test-visible pure function.
 */
export function joinProperties(records: PropertyRecord[], query: PropertyQuery, limit = MAX_MATCHES): JoinResult {
  const key = normaliseQuery(query);
  if (key.empty) {
    throw new Error("query has no address, parcel or owner");
  }

  const searched: Record<string, number> = {};
  const found = new Map<string, JoinedRecord>();
  const queryOwnerKeys = new Set(query.owner === undefined ? [] : ownerKeys(query.owner));

  for (const record of records) {
    searched[record.provenance.source] = (searched[record.provenance.source] ?? 0) + 1;
    const bands: MatchBand[] = [];
    if (key.parcel !== null && parcelKey(record.parcelId) === key.parcel) bands.push("parcel");
    if (key.address !== null && record.addressKey !== null && record.addressKey === key.address) bands.push("address");
    if (
      key.owner !== null &&
      record.owners.some(
        (owner) =>
          (owner.key !== null && owner.key === key.owner) ||
          ownerKeys(owner.name).some((candidate) => queryOwnerKeys.has(candidate)),
      )
    ) {
      bands.push("owner");
    }
    if (bands.length === 0) continue;
    // A record found by a stronger band keeps that band even if another record of the same id adds a weaker one.
    const prior = found.get(record.id);
    const merged = prior === undefined ? bands : [...new Set([...prior.matchedOn, ...bands])];
    found.set(record.id, { record, matchedOn: merged });
  }

  const ordered = [...found.values()].sort((a, b) => {
    const rank = (bands: MatchBand[]) => (bands.includes("parcel") ? 0 : bands.includes("address") ? 1 : 2);
    return rank(a.matchedOn) - rank(b.matchedOn) || a.record.id.localeCompare(b.record.id);
  });

  return {
    query: { address: key.address, parcel: key.parcel, owner: key.owner },
    matches: ordered.slice(0, limit),
    truncated: ordered.length > limit,
    searched,
    caveat: JOIN_CAVEAT,
  };
}
