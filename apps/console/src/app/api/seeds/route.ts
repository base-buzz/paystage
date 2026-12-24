import { NextResponse } from "next/server";

import { insertRow, selectRowsStrict } from "@/lib/supabase";
import {
  checkManifestKey,
  isLever,
  isStatus,
  parseSeedInput,
  seedsQuery,
  type Lever,
  type Seed,
  type SeedStatus,
} from "@/lib/seeds";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * `GET /api/seeds` — the manifest for the datatable. Public and cacheable, per `docs/plan/manifest-loop.md`.
 *
 * **Public on purpose.** The `/manifest` *page* is private and lives on `admin.paystage.xyz` (#1068), but the
 * plan says the data "may be published later" and the endpoint can be opened deliberately when the list is
 * worth showing. This handler is that endpoint: it is read-only, it answers over the same table the page
 * renders, and it carries a short shared cache rather than `no-store`.
 *
 * **A database failure is a 503 that says so.** `selectRows` would collapse "no permission" and "no rows"
 * into the same empty array, and a manifest that reads as "we have no questions" while the table is down is
 * a lie the loop cannot afford. `selectRowsStrict` names the failure and this route forwards the name.
 */
export async function GET(request: Request): Promise<Response> {
  const url = new URL(request.url);
  const status = url.searchParams.get("status");
  const lever = url.searchParams.get("lever");

  if (status !== null && !isStatus(status)) {
    return NextResponse.json(
      { ok: false, error: `unknown status ${JSON.stringify(status)}; expected one of open, promoted, rejected, answered` },
      { status: 400, headers: { "cache-control": "no-store" } },
    );
  }
  if (lever !== null && !isLever(lever)) {
    return NextResponse.json(
      { ok: false, error: `unknown lever ${JSON.stringify(lever)}; expected one of D, R, T, P` },
      { status: 400, headers: { "cache-control": "no-store" } },
    );
  }

  const filters: { status?: SeedStatus; lever?: Lever } = {};
  if (status) filters.status = status as SeedStatus;
  if (lever) filters.lever = lever as Lever;

  const result = await selectRowsStrict<Seed>("research_seeds", seedsQuery(filters));
  if (!result.ok) {
    return NextResponse.json(
      {
        ok: false,
        error: `the research_seeds table could not be read (${result.reason}); this is not an empty manifest`,
        reason: result.reason,
      },
      { status: 503, headers: { "cache-control": "no-store" } },
    );
  }

  return NextResponse.json(
    { ok: true, count: result.rows.length, filters, seeds: result.rows },
    {
      status: 200,
      headers: {
        // Matches the plan's "cacheable" and its 60-second ISR allowance: one origin read, many viewers.
        "cache-control": "public, s-maxage=60, stale-while-revalidate=300",
        "x-manifest-count": String(result.rows.length),
      },
    },
  );
}

/** Derive the next human-quotable id for a lever when the caller does not supply one. */
async function nextSeedId(lever: Lever): Promise<{ id: string } | { error: string }> {
  const result = await selectRowsStrict<{ id: string }>(
    "research_seeds",
    `select=id&id=like.${lever}*&order=id.asc`,
  );
  if (!result.ok) return { error: `the seed table could not be read to allocate an id (${result.reason})` };

  const ids = result.rows.map((row) => row.id);
  const dashed = ids.some((id) => id.startsWith(`${lever}-`));
  const highest = ids.reduce((max, id) => {
    const match = new RegExp(`^${lever}-?(\\d+)$`).exec(id);
    return match ? Math.max(max, Number(match[1])) : max;
  }, 0);
  return { id: `${lever}${dashed ? "-" : ""}${highest + 1}` };
}

/**
 * `POST /api/seeds` — add one seed from a phone with a curl, no checkout and no deploy.
 *
 * The key is checked before the body is read: an unauthenticated caller learns nothing about the parser.
 * A missing server key is a 503, a wrong client key a 401, and neither is ever a silent accept.
 */
export async function POST(request: Request): Promise<Response> {
  const auth = checkManifestKey(request);
  if (!auth.ok) return NextResponse.json({ ok: false, error: auth.error }, { status: auth.status });

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ ok: false, error: "the body is not JSON" }, { status: 400 });
  }

  const parsed = parseSeedInput(body);
  if (!parsed.ok) return NextResponse.json({ ok: false, errors: parsed.errors }, { status: 400 });
  const input = parsed.value;

  let id = input.id;
  const generated = id === undefined;
  if (id === undefined) {
    const allocated = await nextSeedId(input.lever);
    if ("error" in allocated) return NextResponse.json({ ok: false, error: allocated.error }, { status: 503 });
    id = allocated.id;
  }

  // An auto-allocated id can race another writer; retry the allocation instead of overwriting an existing seed.
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const result = await insertRow<Seed>("research_seeds", {
      id,
      lever: input.lever,
      question: input.question,
      settled_by: input.settled_by,
      feeds: input.feeds ?? null,
      status: "open",
      source: input.source ?? "operator",
      produced_rows: [],
    });

    if (result.ok) {
      return NextResponse.json(
        {
          ok: true,
          id: result.row.id,
          seed: result.row,
          /** #1068: the manifest page moved to the admin host; a relative URL here would 404 on the marketing host. */
          url: `https://admin.paystage.xyz/manifest#${encodeURIComponent(result.row.id)}`,
        },
        { status: 201 },
      );
    }
    if (result.reason === "conflict" && generated) {
      const retry = await nextSeedId(input.lever);
      if (!("error" in retry)) {
        id = retry.id;
        continue;
      }
      return NextResponse.json({ ok: false, error: retry.error }, { status: 503 });
    }
    if (result.reason === "conflict") {
      return NextResponse.json(
        { ok: false, error: `a seed with id ${JSON.stringify(id)} already exists`, id },
        { status: 409 },
      );
    }
    return NextResponse.json(
      { ok: false, error: `the seed was not saved (${result.reason})`, reason: result.reason },
      { status: result.reason === "forbidden" ? 403 : 503 },
    );
  }

  return NextResponse.json({ ok: false, error: "could not allocate a free seed id after three attempts" }, { status: 503 });
}
