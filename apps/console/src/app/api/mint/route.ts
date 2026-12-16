import { NextResponse } from "next/server";

import { resolveMintPayTo } from "@/lib/mint/config";
import { inspectSourceDefault } from "@/lib/mint/inspect";
import { parseMintKind } from "@/lib/mint/kind";
import { mintPrice } from "@/lib/mint/pricing";
import { createMint } from "@/lib/mint/store";
import {
  DATASET_MAX_BYTES,
  datasetBasis,
  datasetTierForBytes,
  parseMintMode,
  resolveDatasetPrice,
} from "@/lib/mint/tier";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "cache-control": "no-store", "x-robots-tag": "noindex, nofollow" } as const;

const INPUT_FAILURES = new Set([
  "not_a_string",
  "empty",
  "too_long",
  "invalid_url",
  "bad_scheme",
  "credentials",
  "private_host",
]);

/**
 * `POST /api/mint` — the deliberate act.
 *
 * The source is inspected again here rather than trusted from the wizard's earlier call: the persisted facts and the
 * endpoint's handler must describe a URL this server saw, not one a browser claimed to see. Then the 402 endpoint is
 * registered, the request row is written, and the first challenge is captured.
 *
 * A preview mint is unchanged: at most 256 KB inspected, a `fetch:` handler returning the first 64 KB, priced at the
 * advertised-price median. A dataset mint captures the exact body in the same fetch, stores it as a snapshot (refusing
 * anything over the 10 MB storage cap), registers a `snapshot:` handler that serves `?offset=` / `?range=` reads, and
 * prices it at the seller's price for the snapshot's size tier — never silently at the median.
 */
export async function POST(request: Request): Promise<Response> {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ ok: false, reason: "invalid_json", detail: "the body is not JSON" }, { status: 400, headers: NO_STORE });
  }

  const payload = (body ?? {}) as {
    url?: unknown;
    kind?: unknown;
    mode?: unknown;
    price?: unknown;
    priceMicroUsd?: unknown;
    pay_to?: unknown;
    payTo?: unknown;
  };
  const url = payload.url;
  const kind = parseMintKind(payload.kind);
  if (!kind.ok) {
    return NextResponse.json({ ok: false, reason: "bad_kind", detail: kind.detail }, { status: 400, headers: NO_STORE });
  }
  const mode = parseMintMode(payload.mode);
  if (!mode.ok) {
    return NextResponse.json({ ok: false, reason: "bad_mode", detail: mode.detail }, { status: 400, headers: NO_STORE });
  }
  const payToInput = payload.pay_to !== undefined ? payload.pay_to : payload.payTo;
  const payTo = resolveMintPayTo(payToInput);
  if (!payTo.ok) {
    const status = payTo.reason === "bad_config" ? 500 : 400;
    return NextResponse.json(
      { ok: false, reason: payTo.reason, detail: payTo.detail },
      { status, headers: NO_STORE },
    );
  }

  const outcome =
    mode.mode === "dataset"
      ? await inspectSourceDefault(url, { maxBytes: DATASET_MAX_BYTES, captureBody: true })
      : await inspectSourceDefault(url);
  if (!outcome.ok) {
    const status =
      INPUT_FAILURES.has(outcome.reason)
        ? 400
        : outcome.reason === "timeout"
          ? 504
          : outcome.reason === "body_too_large"
            ? 413
            : 422;
    return NextResponse.json(
      { ok: false, reason: outcome.reason, detail: outcome.detail, url: outcome.url ?? null },
      { status, headers: NO_STORE },
    );
  }

  const origin = new URL(request.url).origin;

  if (mode.mode === "dataset") {
    const tierLookup = datasetTierForBytes(outcome.bytes);
    if (!tierLookup.ok) {
      return NextResponse.json(
        { ok: false, reason: tierLookup.reason, detail: tierLookup.detail, url: outcome.finalUrl },
        { status: tierLookup.reason === "too_large" ? 413 : 422, headers: NO_STORE },
      );
    }
    const priceResult = resolveDatasetPrice({ price: payload.price, priceMicroUsd: payload.priceMicroUsd }, tierLookup.tier);
    if (!priceResult.ok) {
      return NextResponse.json(
        { ok: false, reason: "bad_price", detail: priceResult.detail },
        { status: 400, headers: NO_STORE },
      );
    }
    if (!outcome.body || outcome.body.byteLength === 0) {
      return NextResponse.json(
        { ok: false, reason: "empty", detail: "the source answered no body bytes to snapshot" },
        { status: 422, headers: NO_STORE },
      );
    }
    const basis = datasetBasis({
      tier: tierLookup.tier,
      bytes: outcome.bytes,
      rows: outcome.rows,
      priceMicroUsd: priceResult.priceMicroUsd,
      sellerSet: priceResult.sellerSet,
    });
    const created = await createMint({
      inspect: outcome,
      price: { kind: kind.kind, priceMicroUsd: priceResult.priceMicroUsd, basis },
      origin,
      payTo: payToInput,
      dataset: {
        tier: tierLookup.tier,
        bytes: outcome.body,
        rows: outcome.rows,
        sellerSet: priceResult.sellerSet,
      },
    });
    if (!created.ok) {
      const status =
        created.reason === "write_failed" || created.reason === "not_configured"
          ? 503
          : created.reason === "invalid_pay_to" || created.reason === "unsupported_pay_to_chain"
            ? 400
            : created.reason === "too_large"
              ? 413
              : created.reason === "bad_config"
                ? 500
                : 500;
      return NextResponse.json({ ok: false, reason: created.reason, detail: created.detail }, { status, headers: NO_STORE });
    }
    return NextResponse.json(
      {
        ok: true,
        mode: "dataset",
        tier: tierLookup.tier.id,
        id: created.row.id,
        receiptUrl: `/mint/${created.row.id}`,
        endpointUrl: created.row.endpoint_url,
        listingUrl: created.row.listing_url,
        priceMicroUsd: priceResult.priceMicroUsd,
        payTo: created.row.pay_to,
        payToSource: created.row.pay_to_source ?? "default",
        snapshotBytes: outcome.bytes,
        firstChallenge: created.row.first_challenge_at
          ? { status: created.row.first_challenge_status, capturedAt: created.row.first_challenge_at }
          : null,
      },
      { status: 201, headers: NO_STORE },
    );
  }

  if (payload.price !== undefined || payload.priceMicroUsd !== undefined) {
    return NextResponse.json(
      {
        ok: false,
        reason: "preview_price_fixed",
        detail: "preview mints stay at the advertised-price median; use mode=dataset for a seller-set price",
      },
      { status: 400, headers: NO_STORE },
    );
  }

  let price;
  try {
    price = mintPrice(kind.kind);
  } catch (error) {
    return NextResponse.json(
      {
        ok: false,
        reason: "price_unavailable",
        detail: error instanceof Error ? error.message : "the advertised-price capture is not usable",
      },
      { status: 503, headers: NO_STORE },
    );
  }

  const created = await createMint({ inspect: outcome, price, origin, payTo: payToInput });
  if (!created.ok) {
    const status =
      created.reason === "write_failed" || created.reason === "not_configured"
        ? 503
        : created.reason === "invalid_pay_to" || created.reason === "unsupported_pay_to_chain"
          ? 400
          : 500;
    return NextResponse.json({ ok: false, reason: created.reason, detail: created.detail }, { status, headers: NO_STORE });
  }

  return NextResponse.json(
    {
      ok: true,
      mode: "preview",
      id: created.row.id,
      receiptUrl: `/mint/${created.row.id}`,
      endpointUrl: created.row.endpoint_url,
      listingUrl: created.row.listing_url,
      priceMicroUsd: price.priceMicroUsd,
      payTo: created.row.pay_to,
      payToSource: created.row.pay_to_source ?? "default",
      firstChallenge: created.row.first_challenge_at
        ? { status: created.row.first_challenge_status, capturedAt: created.row.first_challenge_at }
        : null,
    },
    { status: 201, headers: NO_STORE },
  );
}
