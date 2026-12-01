import { NextResponse } from "next/server";
import { MAX_SUBMIT_URL_LENGTH, validateSubmitUrl } from "@/lib/board-submit";
import { probeSeller } from "@/lib/board-probe";
import { upsertRow } from "@/lib/supabase";

export const dynamic = "force-dynamic";

/**
 * A stranger adds a seller (#599): one URL in, one probed row out, **no account anywhere in the path**.
 *
 * Order matters. The URL is validated before anything fetches it — an SSRF check that runs after the request has been made is decoration. The probe then labels
 * the row, and only the *probe's* outcome is stored: the submitter's claim is never the label. A refused URL returns its reason, because a stranger deserves to
 * know why, and a 200 with a silent no-op teaches them nothing.
 *
 * No IP is stored. The first version deliberately has no rate limit rather than a half-built one: a per-address counter is a personal record, and a shared one
 * punishes the wrong people.
 */
export async function POST(request: Request): Promise<Response> {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ ok: false, reason: "the body is not JSON" }, { status: 400 });
  }

  const raw = (body as { url?: unknown } | null)?.url;
  if (typeof raw !== "string" || raw.length > MAX_SUBMIT_URL_LENGTH + 1) {
    return NextResponse.json({ ok: false, reason: `a URL string up to ${MAX_SUBMIT_URL_LENGTH} characters is required` }, { status: 400 });
  }

  const checked = validateSubmitUrl(raw);
  if (!checked.ok) return NextResponse.json({ ok: false, reason: checked.reason }, { status: 400 });

  const url = checked.url;
  const host = new URL(url).hostname.toLowerCase();
  const probe = await probeSeller(url);

  /** Keyed by host: a repeat submission refreshes the probe rather than duplicating the seller, and never touches `claimed_by`. */
  const stored = await upsertRow<{ host: string }>(
    "board_submissions",
    {
      url,
      host,
      outcome: probe.outcome,
      probed_at: probe.probedAt,
      pay_to: probe.payTo,
      network: probe.network,
      price_usdc: probe.priceUsdc,
      detail: probe.detail,
    },
    "host",
  );

  return NextResponse.json(
    {
      ok: true,
      host,
      outcome: probe.outcome,
      probedAt: probe.probedAt,
      status: probe.status,
      payTo: probe.payTo,
      network: probe.network,
      priceUsdc: probe.priceUsdc,
      detail: probe.detail,
      stored: stored !== null,
      meaning:
        probe.outcome === "challenged"
          ? "the URL answered with a payment challenge — this is a seller"
          : probe.outcome === "no-challenge"
            ? "the URL answered, but not with a payment challenge — listed as unclaimed, not as a seller"
            : "the URL did not answer — listed as unprobed",
    },
    { status: 200, headers: { "cache-control": "no-store" } },
  );
}
