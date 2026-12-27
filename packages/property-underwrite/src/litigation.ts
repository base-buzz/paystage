/**
 * Owner litigation flags: for each owner of a property, does a federal docket name them as a party?
 *
 * The matching is the whole product here, so it is stated rather than tuned:
 *
 *  - **Both sides are normalised to `ownerKey()`** (`FIRST LAST`, legal forms and suffixes dropped), so
 *    `JOHNSON, MARK WAYNE` and `Mark W. Johnson` are one key.
 *  - **A docket party is split from the case caption by ` v. `** (`Clouser v. YHB Long Beach LLC` →
 *    `CLOUSER`, `YHB LONG BEACH LLC`), because the caption is the only party list in the bulk data.
 *  - **The match is two whole tokens, equal.** `JOHN SMITH` does not match `JOHN SMYTHE`, and it does
 *    match `JOHN SMITH` in another state. That is why every flag carries the case name, number, court
 *    and band: the caller decides, the product does not claim identity.
 *  - **The query for a person is never widened by a common surname alone.** A one-token owner key is
 *    refused rather than matched, because `SMITH` would flag every owner in America.
 *
 * A docket is a court record, not a finding: being a party is not losing, and a defendant in a debt
 * case and a plaintiff in a foreclosure are both "litigation" but mean opposite things about an owner,
 * which is why `role` is reported when the caption makes it visible (`v.` puts the first party first,
 * by convention plaintiff).
 */

import { ownerKey, ownerKeys } from "./normalise.js";
import type { LitigationMatch, Owner, Provenance, PropertyRecord } from "./types.js";

/** One docket as the docket source supplies it: the caption and its court. */
export interface DocketCase {
  caseId: string;
  caseName: string;
  caseNumber: string;
  court: string;
  url?: string;
}

/** A docket source: cases whose caption mentions a name, with the snapshot they were read from. */
export interface DocketSource {
  snapshot: string;
  /** Cases to search. The caller narrows by its own index; this list is what was actually searched. */
  cases: DocketCase[];
}

/** The band a party match falls in. */
export type LitigationBand = "caption-party" | "caption-any";

/** Always present beside a litigation answer: what a docket party match is and is not. */
export const LITIGATION_CAVEAT =
  "A docket entry is a court record, not a finding: being a party is not losing, and the caption's first party " +
  "is conventionally the plaintiff. Owner matching is normalised name-key equality, not identity, so the same " +
  "name may be another person; read every flag with its case name, number, court and role.";

export interface OwnerLitigationFlag {
  ownerName: string;
  ownerKey: string;
  /** One per matching case; several parties of one case can match one owner. */
  matches: Array<LitigationMatch & { band: LitigationBand; role: "plaintiff" | "defendant" | "unknown" }>;
  /** Present when a one-token key was refused rather than used to flag every matching surname. */
  refused?: "one-token-name";
}

/**
 * Split a caption into its parties. ` v. ` (with variants) is the separator; no separator means the case
 * has one party list (`In re Foo`) and the whole caption is returned as `single`.
 */
export function splitCaption(caption: string): { plaintiffs: string[]; defendants: string[]; single: string[] } {
  const parts = caption.split(/\s+v\.?\s+|\s+vs\.?\s+/i);
  const clean = (value: string) =>
    value
      .replace(/\bet\s+al\.?/gi, "")
      .split(/,|&|\band\b/i)
      .map((party) => party.trim())
      .filter((party) => party.length > 0);
  if (parts.length === 1) return { plaintiffs: [], defendants: [], single: clean(parts[0] as string) };
  const plaintiffs = clean(parts[0] as string);
  const defendants = parts.slice(1).flatMap((part) => clean(part));
  return { plaintiffs, defendants, single: [] };
}

/** Every owner name on a record, deduplicated by its primary key, with all keys that name matches. */
function ownersOf(record: PropertyRecord): Array<{ name: string; key: string; aliases: Set<string> }> {
  const seen = new Map<string, { name: string; aliases: Set<string> }>();
  for (const owner of record.owners as Owner[]) {
    if (owner.key === null) continue;
    const aliases = new Set([owner.key, ...ownerKeys(owner.name)]);
    const prior = seen.get(owner.key);
    if (prior === undefined) seen.set(owner.key, { name: owner.name, aliases });
    else for (const key of aliases) prior.aliases.add(key);
  }
  return [...seen.entries()].map(([key, value]) => ({ key, name: value.name, aliases: value.aliases }));
}

/**
 * Flag each owner of one property against the docket source.
 *
 * A cap bounds the work: a common name in a national docket set can match thousands of cases, and an
 * answer that returns thousands is not readable. `truncated` says when it happened.
 */
export function ownerLitigationFlags(
  records: PropertyRecord[],
  dockets: DocketSource,
  options: { maxMatchesPerOwner?: number } = {},
): { flags: OwnerLitigationFlag[]; truncated: boolean; searchedCases: number } {
  const cap = options.maxMatchesPerOwner ?? 25;
  const owners = new Map<string, { name: string; aliases: Set<string> }>();
  for (const record of records) {
    for (const owner of ownersOf(record)) {
      const prior = owners.get(owner.key);
      if (prior === undefined) owners.set(owner.key, { name: owner.name, aliases: new Set(owner.aliases) });
      else for (const alias of owner.aliases) prior.aliases.add(alias);
    }
  }

  const prepared = dockets.cases.map((c) => {
    const split = splitCaption(c.caseName);
    const party = (value: string, role: "plaintiff" | "defendant" | "unknown") => ({
      raw: value,
      key: ownerKey(value),
      role,
    });
    return {
      case: c,
      parties: [
        ...split.plaintiffs.map((p) => party(p, "plaintiff")),
        ...split.defendants.map((p) => party(p, "defendant")),
        ...split.single.map((p) => party(p, "unknown")),
      ],
    };
  });

  const flags: OwnerLitigationFlag[] = [];
  let truncated = false;
  for (const [key, owner] of owners) {
    const name = owner.name;
    // A one-token key (`SMITH`) is reported as a refusal, never matched: matching a surname would flag
    // every owner in the country.
    if (key.split(" ").length < 2) {
      flags.push({ ownerName: name, ownerKey: key, matches: [], refused: "one-token-name" });
      continue;
    }
    const matches: OwnerLitigationFlag["matches"] = [];
    const seen = new Set<string>();
    let ownerCapHit = false;
    for (const entry of prepared) {
      for (const party of entry.parties) {
        if (party.key === null || !owner.aliases.has(party.key)) continue;
        const matchId = `${entry.case.caseId}:${party.raw}`;
        if (seen.has(matchId)) continue;
        if (matches.length >= cap) {
          truncated = true;
          ownerCapHit = true;
          break;
        }
        seen.add(matchId);
        const provenance: Provenance = {
          source: "federal-dockets",
          recordId: matchId,
          snapshot: dockets.snapshot,
          ...(entry.case.url !== undefined ? { url: entry.case.url } : {}),
        };
        matches.push({
          ownerName: name,
          ownerKey: key,
          caseName: entry.case.caseName,
          caseNumber: entry.case.caseNumber,
          court: entry.case.court,
          caseId: entry.case.caseId,
          partyName: party.raw,
          ...(entry.case.url !== undefined ? { url: entry.case.url } : {}),
          provenance,
          band: "caption-party",
          role: party.role,
        });
      }
      if (ownerCapHit) break;
    }
    if (matches.length > 0) flags.push({ ownerName: name, ownerKey: key, matches });
  }

  return { flags, truncated, searchedCases: dockets.cases.length };
}
