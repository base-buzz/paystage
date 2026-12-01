import { NextResponse } from "next/server";
import { verifyClaim } from "@/lib/board-claim";
import { selectRowsStrict, upsertRow } from "@/lib/supabase";

export const dynamic = "force-dynamic";

/** The address claims are paid to: ours, and the only one a claim can name. */
const TREASURY = "0x1b2272A2Ca1792e8497A8d45Fd3eb8665AE88fAE";

/**
 * Claim a listed seller by paying 1¢ from its payee (#600).
 *
 * The body is `{ host, txHash }`. The host must already be in `board_submissions` — a claim does not create a listing — and the transaction must carry a USDC
 * transfer **from that seller's recorded payee to our treasury**. On success the row is marked claimed and bound to the payee.
 *
 * A claimed row is not a safer row and the response says so: the claim proves who controls the payee, nothing about what the seller sells.
 */
export async function POST(request: Request): Promise<Response> {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ ok: false, reason: "the body is not JSON" }, { status: 400 });
  }

  const host = (body as { host?: unknown } | null)?.host;
  const txHash = (body as { txHash?: unknown } | null)?.txHash;
  if (typeof host !== "string" || typeof txHash !== "string") {
    return NextResponse.json({ ok: false, reason: "host and txHash are required" }, { status: 400 });
  }

  const listed = await selectRowsStrict<{ host: string; pay_to: string | null; claimed_by: string | null }>(
    "board_submissions",
    `select=host,pay_to,claimed_by&host=eq.${encodeURIComponent(host.toLowerCase())}&limit=1`,
  );
  /**
   * An unreadable index is not "not listed": a 404 would tell a seller their project is missing when the truth is that our database refused the read, and they
   * would submit it again. The three outcomes are kept apart on purpose.
   */
  if (!listed.ok) {
    return NextResponse.json({ ok: false, reason: "the board could not be read — try again in a moment" }, { status: 503 });
  }
  const row = listed.rows[0];
  if (!row) return NextResponse.json({ ok: false, reason: "that host is not on the board — submit it first, so there is something to claim" }, { status: 404 });
  if (!row.pay_to) {
    return NextResponse.json({ ok: false, reason: "we have no payee recorded for that seller, so there is nothing to prove control of" }, { status: 409 });
  }
  if (row.claimed_by && row.claimed_by.toLowerCase() !== row.pay_to.toLowerCase()) {
    return NextResponse.json({ ok: false, reason: `that row is already claimed by ${row.claimed_by}` }, { status: 409 });
  }

  const check = await verifyClaim(txHash, row.pay_to, TREASURY);
  if (!check.ok) return NextResponse.json({ ok: false, reason: check.reason }, { status: 400 });

  const updated = await upsertRow<{ host: string; claimed_by: string; claimed_at: string }>(
    "board_submissions",
    { host: row.host, claimed_by: row.pay_to, claimed_at: new Date().toISOString() },
    "host",
  );

  return NextResponse.json(
    {
      ok: true,
      host: row.host,
      claimedBy: row.pay_to,
      amountUsdc: check.amountUsdc,
      stored: updated !== null,
      meaning: "this proves the payee is controlled by whoever holds its key — not that the seller is safe, honest or better ranked on settlements",
    },
    { status: 200, headers: { "cache-control": "no-store" } },
  );
}
