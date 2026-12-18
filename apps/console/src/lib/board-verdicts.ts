import "server-only";

import {
  VERDICTS_LIMIT,
  VERDICT_TABLE,
  type BoardVerdictRow,
  type MeasurementSubmission,
  type VerdictDecision,
} from "@/lib/board-measurements";
import { insertRow, selectRowsStrict, type SelectResult, type WriteResult } from "@/lib/supabase";

/**
 * The verdict store for proof-of-measurement submissions (#1176).
 *
 * One row per unique claim hash. The database's unique constraint on `claim_hash` is the authoritative
 * replay defence: a second insert for the same claim is a 409 conflict, never a second credit. This
 * module wraps the same Supabase helpers the rest of the console uses — no second data path.
 *
 * The row records the claim, the evidence, the bond and the verdict with the check that decided it.
 * It records the bond's released/slashed state; it never moves a token or USDC.
 */
const COLUMNS =
  "id,claim_hash,claim,evidence,bond,submitter,verdict,check_id,observed,reason,bond_status,created_at";

export async function findVerdictByClaimHash(
  claimHash: string,
): Promise<SelectResult<BoardVerdictRow>> {
  return selectRowsStrict<BoardVerdictRow>(
    VERDICT_TABLE,
    `select=${COLUMNS}&claim_hash=eq.${encodeURIComponent(claimHash)}&limit=1`,
  );
}

export async function saveVerdict(
  submission: MeasurementSubmission,
  decision: VerdictDecision,
  now: string = new Date().toISOString(),
): Promise<WriteResult<BoardVerdictRow>> {
  return insertRow<BoardVerdictRow>(VERDICT_TABLE, {
    claim_hash: submission.claimHash,
    claim: submission.claim,
    evidence: submission.evidence,
    bond: submission.bond,
    submitter: submission.bond.address,
    verdict: decision.verdict,
    check_id: decision.check,
    observed: decision.observed,
    reason: decision.reason,
    bond_status: decision.bondStatus,
    created_at: now,
  });
}

export async function readVerdicts(limit: number = VERDICTS_LIMIT): Promise<SelectResult<BoardVerdictRow>> {
  return selectRowsStrict<BoardVerdictRow>(
    VERDICT_TABLE,
    `select=${COLUMNS}&order=created_at.desc&limit=${limit}`,
  );
}
