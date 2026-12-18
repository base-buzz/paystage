import { NextResponse } from "next/server";

import { HOSTED_BY_LABEL, HOSTED_NETWORK, type HostedEndpoint } from "@/lib/hosted-endpoints";
import { buildHostedChallenge, hostedFacilitatorUrl, verifyAndSettleHostedPayment } from "@/lib/hosted-challenge";
import { mintPayTo } from "@/lib/mint/config";
import { checkOpeningChallenge, freeReviewProfile, MAX_REVIEW_BYTES, REVIEW_PRICE_MICRO_USD, reviewDataset } from "@/lib/mint/review";
import { createDohResolver, resolveTarget, validateUrl } from "@/lib/mint/url-guard";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = {
  "cache-control": "no-store",
  "x-robots-tag": "noindex, nofollow",
  "access-control-expose-headers": "PAYMENT-REQUIRED, PAYMENT-RESPONSE",
  vary: "PAYMENT-SIGNATURE",
} as const;

interface ReviewUpload {
  bytes: Uint8Array;
  filename: string;
  endpointUrl: string | null;
  generation: number;
}

type UploadResult =
  | { ok: true; upload: ReviewUpload }
  | { ok: false; status: number; reason: string; detail: string };

function positiveInteger(value: unknown): number | null {
  const number = typeof value === "number" ? value : typeof value === "string" && /^\d+$/.test(value) ? Number(value) : NaN;
  return Number.isSafeInteger(number) && number >= 1 ? number : null;
}

async function readUpload(request: Request): Promise<UploadResult> {
  const contentType = (request.headers.get("content-type") ?? "").toLowerCase();
  const url = new URL(request.url);

  if (contentType.includes("multipart/form-data")) {
    let form: FormData;
    try {
      form = await request.formData();
    } catch {
      return { ok: false, status: 400, reason: "invalid_upload", detail: "the multipart body could not be read" };
    }
    const fileValue = form.get("file");
    if (fileValue === null || typeof fileValue === "string" || typeof (fileValue as Blob).arrayBuffer !== "function") {
      return { ok: false, status: 400, reason: "missing_file", detail: 'upload a dataset as the multipart field "file"' };
    }
    const file = fileValue as File;
    if (file.size > MAX_REVIEW_BYTES) {
      return {
        ok: false,
        status: 413,
        reason: "too_large",
        detail: `the uploaded dataset is larger than ${MAX_REVIEW_BYTES} bytes`,
      };
    }
    const endpointRaw = form.get("endpoint");
    const generation = positiveInteger(form.get("generation")) ?? 1;
    const bytes = new Uint8Array(await file.arrayBuffer());
    return finaliseUpload(bytes, file.name || "", typeof endpointRaw === "string" ? endpointRaw : null, generation);
  }

  if (contentType.includes("application/json")) {
    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return { ok: false, status: 400, reason: "invalid_json", detail: "the body is not JSON" };
    }
    const record = (body ?? {}) as Record<string, unknown>;
    const filename = typeof record.filename === "string" ? record.filename : "";
    const endpointRaw = typeof record.endpoint === "string" ? record.endpoint : null;
    const generation = positiveInteger(record.generation) ?? 1;
    let bytes: Uint8Array;
    if (typeof record.content === "string") {
      bytes = new TextEncoder().encode(record.content);
    } else if (typeof record.base64 === "string") {
      if (!/^[A-Za-z0-9+/=\r\n]+$/.test(record.base64)) {
        return { ok: false, status: 400, reason: "invalid_base64", detail: "base64 is not valid base64" };
      }
      bytes = new Uint8Array(Buffer.from(record.base64, "base64"));
    } else {
      return { ok: false, status: 400, reason: "missing_file", detail: 'the JSON body needs a "content" or "base64" string' };
    }
    if (bytes.byteLength > MAX_REVIEW_BYTES) {
      return {
        ok: false,
        status: 413,
        reason: "too_large",
        detail: `the uploaded dataset is larger than ${MAX_REVIEW_BYTES} bytes`,
      };
    }
    return finaliseUpload(bytes, filename, endpointRaw, generation);
  }

  const length = Number(request.headers.get("content-length") ?? "0");
  if (Number.isFinite(length) && length > MAX_REVIEW_BYTES) {
    return {
      ok: false,
      status: 413,
      reason: "too_large",
      detail: `the uploaded dataset is larger than ${MAX_REVIEW_BYTES} bytes`,
    };
  }
  const bytes = new Uint8Array(await request.arrayBuffer());
  if (bytes.byteLength === 0) {
    return { ok: false, status: 400, reason: "empty_upload", detail: "no dataset bytes were uploaded" };
  }
  if (bytes.byteLength > MAX_REVIEW_BYTES) {
    return {
      ok: false,
      status: 413,
      reason: "too_large",
      detail: `the uploaded dataset is larger than ${MAX_REVIEW_BYTES} bytes`,
    };
  }
  const filename = request.headers.get("x-filename") ?? url.searchParams.get("filename") ?? "";
  const endpoint = url.searchParams.get("endpoint");
  const generation = positiveInteger(url.searchParams.get("generation")) ?? 1;
  return finaliseUpload(bytes, filename, endpoint, generation);
}

function finaliseUpload(bytes: Uint8Array, filename: string, endpointRaw: string | null, generation: number): UploadResult {
  let endpointUrl: string | null = null;
  if (endpointRaw !== null && endpointRaw.trim() !== "") {
    const checked = validateUrl(endpointRaw);
    if (!checked.ok) {
      return {
        ok: false,
        status: 400,
        reason: "bad_endpoint",
        detail: `the live endpoint URL was refused: ${checked.detail}`,
      };
    }
    endpointUrl = checked.url.href;
  }
  return { ok: true, upload: { bytes, filename, endpointUrl, generation } };
}

async function buildChallenge(origin: string) {
  let payTo: string;
  try {
    payTo = mintPayTo();
  } catch (error) {
    return {
      ok: false as const,
      detail: error instanceof Error ? error.message : "MINT402_PAY_TO is not a valid address",
    };
  }
  const endpoint: HostedEndpoint = {
    slug: "mint-review",
    price_micro_usd: REVIEW_PRICE_MICRO_USD,
    handler: "review",
    pay_to: payTo,
    network: HOSTED_NETWORK,
  };
  try {
    const challenge = await buildHostedChallenge(endpoint, `${origin}/api/mint/review`);
    return { ok: true as const, endpoint, challenge };
  } catch (error) {
    return {
      ok: false as const,
      detail: error instanceof Error ? error.message : "the review challenge could not be built",
    };
  }
}

function freePreview(upload: ReviewUpload) {
  try {
    return freeReviewProfile(upload.bytes, upload.filename);
  } catch (error) {
    return { error: error instanceof Error ? error.message : "the dataset could not be read" };
  }
}

/**
 * `GET /api/mint/review` — the service's own opening challenge.
 *
 * The review itself is a paid 402 endpoint. This GET is the free mechanical half for a caller that has no file yet:
 * the service challenge and the terms, no upload, no report.
 */
export async function GET(request: Request): Promise<Response> {
  const origin = new URL(request.url).origin;
  const built = await buildChallenge(origin);
  if (!built.ok) {
    return NextResponse.json(
      { ok: false, reason: "challenge_unavailable", detail: built.detail },
      { status: 503, headers: NO_STORE },
    );
  }
  return NextResponse.json(
    {
      ...built.challenge.paymentRequired,
      ok: false,
      error: "payment_required",
      hosted_by: HOSTED_BY_LABEL,
      review: {
        private: true,
        price_micro_usd: REVIEW_PRICE_MICRO_USD,
        free_half: "row count, columns, null density and the live endpoint's opening challenge",
        paid_half: "private quality report, buyer impact, reproducible-query claims and a fix list ordered by cost to fix",
      },
    },
    {
      status: 402,
      headers: {
        ...NO_STORE,
        "payment-required": built.challenge.header,
      },
    },
  );
}

/**
 * `POST /api/mint/review` — upload a dataset and get the private review.
 *
 * Unpaid: a real x402 v2 402 whose body carries the free mechanical profile (row count, columns, null density) and
 * the live endpoint's own opening challenge when one was supplied. Paid: the full report, returned only after the
 * facilitator verifies and settles the review payment.
 */
export async function POST(request: Request): Promise<Response> {
  const uploadResult = await readUpload(request);
  if (!uploadResult.ok) {
    return NextResponse.json(
      { ok: false, reason: uploadResult.reason, detail: uploadResult.detail },
      { status: uploadResult.status, headers: NO_STORE },
    );
  }
  const upload = uploadResult.upload;
  if (upload.endpointUrl) {
    // The syntactic guard is not the whole SSRF check: resolve the hostname and refuse any private address before
    // the endpoint opening challenge or a live query leaves the Worker.
    const resolved = await resolveTarget(new URL(upload.endpointUrl), createDohResolver(fetch));
    if (!resolved.ok) {
      return NextResponse.json(
        { ok: false, reason: "bad_endpoint", detail: `the live endpoint was refused: ${resolved.detail}` },
        { status: 400, headers: NO_STORE },
      );
    }
  }
  const preview = freePreview(upload);

  const origin = new URL(request.url).origin;
  const built = await buildChallenge(origin);
  if (!built.ok) {
    return NextResponse.json(
      { ok: false, reason: "challenge_unavailable", detail: built.detail },
      { status: 503, headers: NO_STORE },
    );
  }
  const challengeHeaders = {
    ...NO_STORE,
    "payment-required": built.challenge.header,
  };

  if ("error" in preview) {
    return NextResponse.json(
      { ok: false, reason: "invalid_dataset", detail: preview.error },
      { status: 400, headers: NO_STORE },
    );
  }

  // The free half is mechanical; it is returned on the unpaid 402, never as a full report.
  const freeBody = {
    ...built.challenge.paymentRequired,
    ok: false,
    error: "payment_required",
    hosted_by: HOSTED_BY_LABEL,
    review: {
      private: true,
      price_micro_usd: REVIEW_PRICE_MICRO_USD,
      free: preview,
      paid_half: "private quality report, buyer impact, reproducible-query claims and a fix list ordered by cost to fix",
    },
  };

  // The endpoint's own opening challenge is part of the free mechanical half, so an unpaid upload with an endpoint
  // still proves whether a buyer hits a real 402 or something else.
  const endpointOpeningChallenge = upload.endpointUrl
    ? await checkOpeningChallenge(upload.endpointUrl, fetch)
    : null;
  const freeWithChallenge = { ...freeBody, endpoint_opening_challenge: endpointOpeningChallenge };

  const paymentSignature = request.headers.get("payment-signature");
  if (!paymentSignature) {
    return NextResponse.json(freeWithChallenge, { status: 402, headers: challengeHeaders });
  }

  if (!hostedFacilitatorUrl()) {
    return NextResponse.json(
      {
        ...freeWithChallenge,
        error: "payment_verification_not_configured",
        detail:
          "this deployment can serve the 402 challenge and the review, but has no facilitator to verify or settle a payment, so the paid report is not served. FACILITATOR_URL must be set for paid calls.",
      },
      { status: 402, headers: challengeHeaders },
    );
  }

  const payment = await verifyAndSettleHostedPayment(paymentSignature, built.challenge.paymentRequired.accepts);
  if (!payment.ok) {
    return NextResponse.json(
      { ...freeWithChallenge, error: "payment_not_verified", detail: payment.reason },
      { status: 402, headers: challengeHeaders },
    );
  }

  let report;
  try {
    report = await reviewDataset({
      bytes: upload.bytes,
      filename: upload.filename,
      endpointUrl: upload.endpointUrl,
      generation: upload.generation,
    });
  } catch (error) {
    return NextResponse.json(
      { ok: false, reason: "invalid_dataset", detail: error instanceof Error ? error.message : "the dataset could not be read" },
      { status: 400, headers: NO_STORE },
    );
  }

  return NextResponse.json(report, {
    status: 200,
    headers: {
      ...NO_STORE,
      "payment-response": payment.responseHeader,
      "x-payment-transaction": payment.transaction,
      "x-review-private": "seller-only",
    },
  });
}
