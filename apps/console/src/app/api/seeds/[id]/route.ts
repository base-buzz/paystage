import { NextResponse } from "next/server";

import { updateRows } from "@/lib/supabase";
import { checkManifestKey, parseSeedPatch, type Seed } from "@/lib/seeds";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * `PATCH /api/seeds/:id` — promote, reject with a reason, or attach the backlog rows a seed produced.
 *
 * The rejection rule lives in `parseSeedPatch` so the page, a future form and this endpoint cannot drift:
 * **without `rejected_reason` the request is a 400**, because a rejected seed with no reason is a seed that
 * gets re-filed, and the loop then pays for the same question twice.
 */
export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  const auth = checkManifestKey(request);
  if (!auth.ok) return NextResponse.json({ ok: false, error: auth.error }, { status: auth.status });

  const { id } = await context.params;
  const seedId = (id ?? "").trim();
  if (!seedId) return NextResponse.json({ ok: false, error: "the seed id is in the path" }, { status: 400 });

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ ok: false, error: "the body is not JSON" }, { status: 400 });
  }

  const parsed = parseSeedPatch(body);
  if (!parsed.ok) return NextResponse.json({ ok: false, errors: parsed.errors }, { status: 400 });

  const result = await updateRows<Seed>(
    "research_seeds",
    parsed.columns,
    `id=eq.${encodeURIComponent(seedId)}`,
  );

  if (result.ok) return NextResponse.json({ ok: true, id: result.row.id, seed: result.row }, { status: 200 });

  if (result.reason === "not_found") {
    return NextResponse.json({ ok: false, error: `no seed with id ${JSON.stringify(seedId)}` }, { status: 404 });
  }
  if (result.reason === "forbidden") {
    return NextResponse.json({ ok: false, error: "the seed table refused the write (forbidden)" }, { status: 403 });
  }
  return NextResponse.json(
    { ok: false, error: `the seed was not changed (${result.reason})`, reason: result.reason },
    { status: 503 },
  );
}
