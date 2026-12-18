import { NextResponse } from "next/server";

import { evaluateClaim, parseSubmission, type BoardVerdictRow } from "@/lib/board-measurements";
import { probeSeller } from "@/lib/board-probe";
import { findVerdictByClaimHash, saveVerdict } from "@/lib/board-verdicts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/board/measurements — the proof-of-measurement submission path (#1176).
 *
 * Body: `{ claim, evidence, bond }`.
 *
 *   claim     `{ kind, target, payee?, priceUsdc? }` — one of challenge, dead_host, payee_binding,
 *             corrected_price. The target is validated as a public https URL before anything probes it.
 *   evidence  an object describing what was observed; recorded for audit, never used as the label.
 *   bond      `{ address, amount, commitment? }` — the submitter's address (credit) and a recorded
 *             bond commitment. **No token or USDC is transferred anywhere in this path.**
 *
 * The board re-runs its own probe and stores one verdict row: accepted/rejected, the check that decided
 * (`check_id`), the reason when rejected, and the bond's released/slashed state. The unique claim hash
 * makes the same claim submitted twice return the first verdict with `duplicate: true` and no second
 * credit — the replay defence.
 *
 * Status: 400 malformed request (no verdict, no slash) · 201 new verdict recorded (accepted or rejected)
 * · 200 duplicate of an existing verdict · 503 the probe or the verdict store could not run.
 */
const NO_STORE = { "cache-control": "no-store" };

function responseBody(row: BoardVerdictRow, duplicate: boolean): Record<string, unknown> {
  const accepted = row.verdict === "accepted";
  return {
    ok: true,
    duplicate,
    verdictId: row.id,
    claimHash: row.claim_hash,
    verdict: row.verdict,
    check: row.check_id,
    reason: row.reason,
    bondStatus: row.bond_status,
    address: row.submitter,
    /** True only when this request created the accepted verdict; a replay earns nothing. */
    credited: accepted && !duplicate,
    observed: row.observed ?? null,
    stored: true,
    meaning: duplicate
      ? "this exact claim already has a verdict; the existing record stands and a repeat submission earns nothing"
      : accepted
        ? "the board's check confirmed the claim; it is published credited to the submitter's address and the bond is released"
        : "the board's check rejected the claim; the reason and deciding check are recorded and the bond is slashed (no token or USDC moves in this path)",
  };
}

export async function POST(request: Request): Promise<Response> {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ ok: false, reason: "the body is not JSON" }, { status: 400, headers: NO_STORE });
  }

  const parsed = parseSubmission(body);
  if (!parsed.ok) {
    return NextResponse.json({ ok: false, reason: parsed.reason }, { status: 400, headers: NO_STORE });
  }
  const { submission } = parsed;

  /** Cheap replay path: a claim already judged returns its stored verdict without probing again. */
  const existing = await findVerdictByClaimHash(submission.claimHash);
  if (existing.ok && existing.rows[0]) {
    return NextResponse.json(responseBody(existing.rows[0], true), { status: 200, headers: NO_STORE });
  }

  let decision;
  try {
    decision = await evaluateClaim(submission.claim, probeSeller);
  } catch {
    return NextResponse.json(
      {
        ok: false,
        reason: "the board's probe could not run, so no verdict was recorded and no bond was slashed",
      },
      { status: 503, headers: NO_STORE },
    );
  }

  const saved = await saveVerdict(submission, decision);
  if (saved.ok) {
    return NextResponse.json(responseBody(saved.row, false), { status: 201, headers: NO_STORE });
  }

  /** Two submissions of one claim can race past the read above; the unique constraint decides, and the loser sees the winner. */
  if (saved.reason === "conflict") {
    const winner = await findVerdictByClaimHash(submission.claimHash);
    if (winner.ok && winner.rows[0]) {
      return NextResponse.json(responseBody(winner.rows[0], true), { status: 200, headers: NO_STORE });
    }
    return NextResponse.json(
      { ok: false, reason: "this claim was already recorded, but the existing verdict could not be read" },
      { status: 503, headers: NO_STORE },
    );
  }

  return NextResponse.json(
    {
      ok: false,
      reason: `the verdict was not saved (${saved.reason})`,
      reasonCode: saved.reason,
    },
    { status: saved.reason === "forbidden" ? 403 : 503, headers: NO_STORE },
  );
}
