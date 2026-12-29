/**
 * The underwriting answer: one property identity, its assessment trajectory, its 311 distress index and
 * its owners' litigation flags, with the provenance of each and the caveats that stop any of them being
 * read as a verdict.
 *
 * The assembly is deliberately thin. Each part is computed by its own module with its own rules, and
 * this file only decides what goes beside what and which refusals survive into the answer. The shape
 * rule is the one every part follows: **a number never travels without its counts and its source**, and
 * **a source that could not be read is a named refusal, never an empty list**.
 */

import { buildDistressIndex, type DistressIndex } from "./distress.js";
import { joinProperties, type JoinResult, type PropertyQuery } from "./join.js";
import { LITIGATION_CAVEAT, ownerLitigationFlags, type DocketSource, type OwnerLitigationFlag } from "./litigation.js";
import { TRAJECTORY_CAVEAT, trajectoryOf, type Trajectory } from "./trajectory.js";
import type { PropertyRecord, ServiceRequest, SourceRefusal } from "./types.js";

export interface UnderwriteInput {
  /** Every normalised property record the deployment holds for the query's sources. */
  records: PropertyRecord[];
  /** 311 requests already filtered to the queried address (or its BBL). */
  requests?: ServiceRequest[];
  /** Dockets to flag the owners against. */
  dockets?: DocketSource;
  /** The query: address, parcel id, owner name, or any combination. */
  query: PropertyQuery;
  /** The instant the answer is dated at, ISO. Required: a distress window with no end is not reproducible. */
  now: string;
  /** The 311 window in days; defaults to 365. */
  windowDays?: number;
  /** Per-source refusals the caller already knows about (a file that could not be read). */
  refusals?: SourceRefusal[];
}

export interface UnderwriteAnswer {
  query: JoinResult["query"];
  /** Every joined record, strongest band first. */
  properties: JoinResult["matches"];
  /** Per-source counts of what was searched, so a zero is distinguishable from an unread source. */
  searched: JoinResult["searched"];
  truncated: boolean;
  trajectory: Trajectory;
  distress: DistressIndex | null;
  litigation: { flags: OwnerLitigationFlag[]; truncated: boolean; searchedCases: number } | null;
  refusals: SourceRefusal[];
  caveats: string[];
  asOf: string;
}

export function underwrite(input: UnderwriteInput): UnderwriteAnswer {
  const joined = joinProperties(input.records, input.query);
  const records = joined.matches.map((match) => match.record);

  const distress =
    input.requests === undefined
      ? null
      : buildDistressIndex(input.requests, {
          now: input.now,
          ...(input.windowDays === undefined ? {} : { windowDays: input.windowDays }),
        });

  const litigation = input.dockets === undefined ? null : ownerLitigationFlags(records, input.dockets);

  const caveats = [joined.caveat, TRAJECTORY_CAVEAT];
  if (distress !== null) caveats.push(distress.caveat);
  if (litigation !== null) caveats.push(LITIGATION_CAVEAT);

  return {
    query: joined.query,
    properties: joined.matches,
    searched: joined.searched,
    truncated: joined.truncated,
    trajectory: trajectoryOf(records),
    distress,
    litigation,
    refusals: input.refusals ?? [],
    caveats,
    asOf: input.now,
  };
}
