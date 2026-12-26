/**
 * #2096 — the OFAC name screen over a stored snapshot, returning the response contract in
 * `ofac-screen-contract.ts`. The screen is pure: it takes a snapshot and a name and makes no network call.
 * The data-resident handler (#2091) supplies the snapshot; this module owns the matching, the candidate
 * shape and the wording so the handler cannot drift from the contract.
 *
 * Matching is deliberately two-band and score-free:
 *  - exact: the normalised query equals the normalised primary name or an alias (name preferred at a tie);
 *  - token: only when no exact candidate exists and the query has at least two tokens, every query token
 *    appears in the candidate's name or alias tokens. "Mohammed Ali" is a candidate list, not a hit.
 *
 * Candidate order is deterministic (ENT_NUM numeric ascending, then field/value) and carries no ranking.
 */

import {
  OFAC_CONFIRMING_FIELDS,
  OFAC_SCREEN_SCHEMA_VERSION,
  OFAC_SCREEN_SCOPE,
  assertOfacScreenResponse,
  ofacScreenDisclaimer,
  ofacScreenWording,
  type OfacAddress,
  type OfacAlias,
  type OfacCandidate,
  type OfacCandidateType,
  type OfacRemarks,
  type OfacScreenResponse,
  type OfacVessel,
} from "./ofac-screen-contract";

export const OFAC_MAX_NAME_LENGTH = 200;
export const OFAC_MAX_CANDIDATES = 50;

/** One stored OFAC record, after the builder joins SDN.CSV with ALT.CSV and ADD.CSV. */
export interface OfacScreenRecord {
  ent_num: string;
  name: string;
  type: OfacCandidateType;
  programs: string[];
  aliases: OfacAlias[];
  addresses: OfacAddress[];
  remarks: OfacRemarks;
  title?: string | null;
  vessel?: OfacVessel | null;
}

/** The stored snapshot the screen reads. `snapshot_date` is the list's publication snapshot date. */
export interface OfacScreenSnapshot {
  snapshot_date: string;
  records: OfacScreenRecord[];
}

export class OfacScreenInputError extends Error {
  readonly code: "screen_name_required" | "screen_name_invalid";

  constructor(code: "screen_name_required" | "screen_name_invalid", message: string) {
    super(message);
    this.name = "OfacScreenInputError";
    this.code = code;
  }
}

/** A missing or malformed snapshot is an error, never a no-match. */
export class OfacScreenUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "OfacScreenUnavailableError";
  }
}

const SNAPSHOT_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function assertOfacScreenSnapshot(snapshot: OfacScreenSnapshot): void {
  if (!snapshot || typeof snapshot !== "object" || !Array.isArray(snapshot.records)) {
    throw new OfacScreenUnavailableError("the OFAC snapshot is unavailable or has no records array");
  }
  if (typeof snapshot.snapshot_date !== "string" || !SNAPSHOT_DATE_RE.test(snapshot.snapshot_date)) {
    throw new OfacScreenUnavailableError("the OFAC snapshot has no valid snapshot_date (YYYY-MM-DD)");
  }
  if (snapshot.records.length === 0) {
    throw new OfacScreenUnavailableError("the OFAC snapshot has no records; refusing to answer no_match from an empty list");
  }
}

/** Case, punctuation, diacritics and whitespace are not identity; apostrophes are removed, not spaced. */
export function normalizeOfacName(value: string): string {
  return value
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/['’`]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
}

function tokensOf(normalized: string): string[] {
  return normalized.split(" ").filter((token) => token.length > 0);
}

interface MatchHit {
  matched_field: "name" | "alias";
  matched_value: string;
  method: "exact" | "token";
}

function exactMatch(record: OfacScreenRecord, normalizedQuery: string): MatchHit | null {
  if (normalizeOfacName(record.name) === normalizedQuery) {
    return { matched_field: "name", matched_value: record.name, method: "exact" };
  }
  for (const alias of record.aliases) {
    if (normalizeOfacName(alias.name) === normalizedQuery) {
      return { matched_field: "alias", matched_value: alias.name, method: "exact" };
    }
  }
  return null;
}

function tokenMatch(record: OfacScreenRecord, queryTokens: string[]): MatchHit | null {
  const containsAll = (value: string): boolean => {
    const candidateTokens = new Set(tokensOf(normalizeOfacName(value)));
    return queryTokens.every((token) => candidateTokens.has(token));
  };
  if (containsAll(record.name)) {
    return { matched_field: "name", matched_value: record.name, method: "token" };
  }
  for (const alias of record.aliases) {
    if (containsAll(alias.name)) {
      return { matched_field: "alias", matched_value: alias.name, method: "token" };
    }
  }
  return null;
}

function candidateFrom(record: OfacScreenRecord, hit: MatchHit, snapshotDate: string): OfacCandidate {
  const candidate: OfacCandidate = {
    ent_num: record.ent_num,
    name: record.name,
    type: record.type,
    programs: [...record.programs],
    aliases: record.aliases.map((alias) => ({ name: alias.name, type: alias.type })),
    addresses: record.addresses.map((address) => ({
      address: address.address,
      city: address.city,
      state: address.state,
      postal_code: address.postal_code,
      country: address.country,
    })),
    remarks: {
      dob: [...record.remarks.dob],
      pob: [...record.remarks.pob],
      nationality: [...record.remarks.nationality],
      digital_currency_addresses: [...record.remarks.digital_currency_addresses],
      raw: record.remarks.raw,
    },
    matched_field: hit.matched_field,
    matched_value: hit.matched_value,
    method: hit.method,
    snapshot_date: snapshotDate,
    confirming_fields: [...OFAC_CONFIRMING_FIELDS],
  };
  if (record.title !== undefined) candidate.title = record.title;
  if (record.vessel !== undefined) {
    candidate.vessel = record.vessel
      ? {
          type: record.vessel.type,
          flag: record.vessel.flag,
          tonnage: record.vessel.tonnage,
          owner: record.vessel.owner,
          call_sign: record.vessel.call_sign,
        }
      : null;
  }
  return candidate;
}

/** Deterministic order by ENT_NUM, never by a similarity or popularity figure. */
function compareCandidates(a: OfacCandidate, b: OfacCandidate): number {
  const aNum = Number(a.ent_num);
  const bNum = Number(b.ent_num);
  if (Number.isSafeInteger(aNum) && Number.isSafeInteger(bNum) && aNum !== bNum) return aNum - bNum;
  if (a.ent_num !== b.ent_num) return a.ent_num < b.ent_num ? -1 : 1;
  if (a.matched_field !== b.matched_field) return a.matched_field < b.matched_field ? -1 : 1;
  if (a.matched_value !== b.matched_value) return a.matched_value < b.matched_value ? -1 : 1;
  return 0;
}

/**
 * Screen one name against a stored snapshot and return the contract response. Throws
 * `OfacScreenInputError` for a missing/invalid name and `OfacScreenUnavailableError` when the snapshot is
 * missing or empty — neither is ever turned into a no-match.
 */
export function screenOfac(snapshot: OfacScreenSnapshot, rawName: string): OfacScreenResponse {
  if (typeof rawName !== "string") {
    throw new OfacScreenInputError("screen_name_invalid", "`name` must be a string");
  }
  const name = rawName.trim();
  if (name.length === 0) {
    throw new OfacScreenInputError("screen_name_required", "`name` must not be empty");
  }
  if (name.length > OFAC_MAX_NAME_LENGTH) {
    throw new OfacScreenInputError(
      "screen_name_invalid",
      `\`name\` is ${name.length} characters; the OFAC screen accepts up to ${OFAC_MAX_NAME_LENGTH}`,
    );
  }
  const normalized = normalizeOfacName(name);
  if (normalized.length === 0) {
    throw new OfacScreenInputError("screen_name_invalid", "`name` has no letters or digits to screen");
  }
  assertOfacScreenSnapshot(snapshot);

  const hits: Array<{ record: OfacScreenRecord; hit: MatchHit }> = [];
  for (const record of snapshot.records) {
    const hit = exactMatch(record, normalized);
    if (hit !== null) hits.push({ record, hit });
  }

  if (hits.length === 0) {
    const queryTokens = tokensOf(normalized);
    if (queryTokens.length >= 2) {
      for (const record of snapshot.records) {
        const hit = tokenMatch(record, queryTokens);
        if (hit !== null) hits.push({ record, hit });
      }
    }
  }

  const sorted = hits
    .map(({ record, hit }) => candidateFrom(record, hit, snapshot.snapshot_date))
    .sort(compareCandidates);
  const truncated = sorted.length > OFAC_MAX_CANDIDATES;
  const candidates = sorted.slice(0, OFAC_MAX_CANDIDATES);
  const verdict = candidates.length > 0 ? "possible_match" : "no_match";

  const response: OfacScreenResponse = {
    schema_version: OFAC_SCREEN_SCHEMA_VERSION,
    verdict,
    wording: ofacScreenWording(verdict, snapshot.snapshot_date),
    snapshot_date: snapshot.snapshot_date,
    scope: OFAC_SCREEN_SCOPE,
    query: { name, normalized },
    confirming_fields: [...OFAC_CONFIRMING_FIELDS],
    candidates,
    candidate_count: candidates.length,
    truncated,
    disclaimer: ofacScreenDisclaimer(verdict),
  };

  // The screen cannot return a response that breaks its own contract (a score field, missing date/scope).
  assertOfacScreenResponse(response);
  return response;
}
