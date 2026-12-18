import { NextResponse } from "next/server";

import { publicSuspension } from "@/lib/mint/takedown";
import { activeTakedownFor } from "@/lib/mint/takedown-store";
import { readMintRequest } from "@/lib/mint/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const HEADERS = { "cache-control": "no-store", "x-robots-tag": "noindex, nofollow" } as const;

/**
 * `GET /api/mint/<id>/notice` — the seller's notice for one minted endpoint (#1243).
 *
 * The seller holds the receipt URL `/mint/<id>`, and the receipt page prints the same suspension notice. This JSON
 * form is the machine-readable copy: it says whether the endpoint is suspended and, if so, who asked, when, what was
 * removed and why, plus the seller notice. It never exposes requester_contact or operator notes.
 */
export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  const { id } = await context.params;
  const read = await readMintRequest(id);
  if (!read.ok) {
    const status = read.reason === "not_found" ? 404 : 503;
    return NextResponse.json({ ok: false, error: read.reason }, { status, headers: HEADERS });
  }

  const takedown = await activeTakedownFor(read.row.endpoint_slug);
  if (!takedown.ok) {
    return NextResponse.json({ ok: false, error: takedown.reason }, { status: 503, headers: HEADERS });
  }
  return NextResponse.json(
    {
      ok: true,
      receiptId: read.row.id,
      endpoint: read.row.endpoint_slug,
      endpointUrl: read.row.endpoint_url,
      suspended: Boolean(takedown.takedown),
      notice: takedown.takedown ? publicSuspension(takedown.takedown) : null,
    },
    { headers: HEADERS },
  );
}
