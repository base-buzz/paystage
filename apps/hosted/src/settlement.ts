/**
 * Capture who actually paid.
 *
 * The most important number this project cannot currently report is "how many distinct
 * addresses paid us". Every event row has `tx_hash: null` because nothing read the settlement
 * receipt, so "external users" is unmeasurable and the honest answer to a stranger asking is
 * "we do not know".
 *
 * The x402 middleware settles before responding and echoes the result in `PAYMENT-RESPONSE`:
 * base64 JSON with `success`, `transaction` (or `txHash`), `network` and `payer`. Reading it
 * after the handler is the only place the payer exists — it is not in the request.
 *
 * Rules:
 *  - never change the response. This observes; it must not fail a payment that succeeded.
 *  - an unreadable or unsigned receipt is logged as a missing payer, never guessed at.
 *  - a free-tier call has no settlement at all and is skipped rather than recorded as unpaid.
 */

import type { MiddlewareHandler } from "hono";
import {
  MANDATE_SERIAL_VAR,
  normaliseMandateSerial,
  provenanceFromHeaders,
  provenanceKeyFrom,
  recordEvent,
  sourceFromHeaders,
  type CallerProvenance,
  type TelemetrySource,
} from "./telemetry.js";

export interface SettlementReceipt {
  success?: boolean;
  payer?: string;
  transaction?: string;
  txHash?: string;
  network?: string;
  /** Atomic units the facilitator reports as settled. Present on a v2 settle response. */
  amount?: string | number;
  /** Scheme-specific settle extras; batch-settlement carries channelState and chargedAmount here. */
  extra?: {
    chargedAmount?: string;
    channelState?: {
      channelId?: string;
      balance?: string;
      totalClaimed?: string;
      chargedCumulativeAmount?: string;
      withdrawRequestedAt?: number;
      refundNonce?: string;
    };
    settlement?: string;
    channelId?: string;
    settlement_statement?: string;
    [key: string]: unknown;
  };
}

/** Decode the `PAYMENT-RESPONSE` header. Returns null when absent or unparseable. */
export function decodeSettlement(header: string | null): SettlementReceipt | null {
  if (!header) return null;
  try {
    const json = typeof atob === "function"
      ? atob(header)
      : Buffer.from(header, "base64").toString("utf8");
    const parsed = JSON.parse(json) as unknown;
    if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    return parsed as SettlementReceipt;
  } catch {
    return null;
  }
}

/** Lowercase-normalise an address so the same payer cannot count twice by casing. */
export function normalisePayer(payer: unknown): string | null {
  if (typeof payer !== "string") return null;
  const trimmed = payer.trim().toLowerCase();
  return /^0x[0-9a-f]{40}$/.test(trimmed) ? trimmed : null;
}

/**
 * Atomic units → USDC. Returns null rather than assuming a scale: an amount we cannot read is a
 * missing number, and `null` is honest while `0.000` looks like "nobody paid".
 */
export function atomicToUsdc(atomic: unknown): number | null {
  const text =
    typeof atomic === "string" ? atomic.trim() : typeof atomic === "number" ? String(atomic) : null;
  if (text === null || !/^\d+$/.test(text)) return null;
  const value = Number(text) / 1e6;
  return Number.isFinite(value) ? value : null;
}

/**
 * The payee and amount the caller actually signed for.
 *
 * The settle receipt carries `amount` but not the payee, so the payee has to come from the payment
 * the client sent — base64 JSON with `accepted` requirements, under `payment-signature` (v2) or
 * `x-payment` (v1). Reading it here is not trust: it is the same document the facilitator settled
 * against, recorded so a later audit can compare the two.
 */
export interface DecodedPaymentHeader {
  payTo: string | null;
  atomicAmount: string | null;
  /** Scheme the caller accepted (`exact`, `batch-settlement`, …), when readable. */
  scheme: string | null;
  /** Batch-settlement channelId from the signed voucher, when present. */
  channelId: string | null;
  /** Cumulative voucher ceiling from the signed voucher, when present. */
  voucherCumulativeAmount: string | null;
  /** `deposit`, `voucher`, `refund` for batch-settlement payloads. */
  batchPayloadType: string | null;
}

export function decodePaymentSignature(header: string | null | undefined): DecodedPaymentHeader {
  const empty: DecodedPaymentHeader = {
    payTo: null,
    atomicAmount: null,
    scheme: null,
    channelId: null,
    voucherCumulativeAmount: null,
    batchPayloadType: null,
  };
  if (!header) return empty;
  try {
    const json = typeof atob === "function"
      ? atob(header)
      : Buffer.from(header, "base64").toString("utf8");
    const parsed = JSON.parse(json) as {
      accepted?: { payTo?: unknown; amount?: unknown; scheme?: unknown };
      payload?: {
        type?: unknown;
        voucher?: { channelId?: unknown; maxClaimableAmount?: unknown };
        channelConfig?: { receiver?: unknown };
      };
    };
    const accepted = parsed?.accepted ?? {};
    const payload = parsed?.payload ?? {};
    const voucher = payload?.voucher ?? {};
    return {
      payTo: normalisePayer(accepted.payTo),
      atomicAmount: typeof accepted.amount === "string" ? accepted.amount : null,
      scheme: typeof accepted.scheme === "string" ? accepted.scheme : null,
      channelId:
        typeof voucher.channelId === "string" && /^0x[0-9a-fA-F]{64}$/.test(voucher.channelId)
          ? voucher.channelId.toLowerCase()
          : null,
      voucherCumulativeAmount:
        typeof voucher.maxClaimableAmount === "string" ? voucher.maxClaimableAmount : null,
      batchPayloadType: typeof payload.type === "string" ? payload.type : null,
    };
  } catch {
    return empty;
  }
}

/**
 * Name the channel and the settlement kind on a batch-settlement `PAYMENT-RESPONSE`.
 *
 * The protocol response carries `extra.channelState.channelId` and `chargedAmount`, but it never
 * says in words that the per-call settlement is a voucher against that channel rather than a
 * per-call transaction. Additive only: exact responses are returned untouched (`null`). Returns
 * the re-encoded header, or null when there is nothing to add.
 */
export function batchSettlementResponseHeader(
  header: string | null,
  paymentHeader: string | null | undefined,
): string | null {
  const receipt = decodeSettlement(header);
  if (receipt === null || receipt.success !== true) return null;
  const signed = decodePaymentSignature(paymentHeader);
  if (signed.scheme !== "batch-settlement") return null;
  const channelId =
    (typeof receipt.extra?.channelState?.channelId === "string"
      ? receipt.extra.channelState.channelId.toLowerCase()
      : null) ?? signed.channelId;
  const statement =
    `settled by a cumulative voucher against channel ${channelId ?? "unstated"}, not a per-call transaction`;
  const enriched: SettlementReceipt = {
    ...receipt,
    extra: {
      ...(receipt.extra ?? {}),
      ...(channelId === null ? {} : { channelId }),
      settlement: "voucher",
      settlement_statement: statement,
    },
  };
  const text = JSON.stringify(enriched);
  return typeof btoa === "function"
    ? btoa(text)
    : Buffer.from(text, "utf8").toString("base64");
}

/**
 * The row we record for a settlement. Pure, so the reason codes can be tested without a Worker.
 *
 * `amount_usdc` and `pay_to` were missing from every row until 2026-11-17 — the columns existed, were
 * queried by the lander strip, and were never written, so our own settled volume read 0.000 USDC while
 * the count was right. A missing field now says so in `reason_codes` instead of looking like no volume.
 */
export function settlementEvent(input: {
  receipt: SettlementReceipt;
  paymentHeader: string | null | undefined;
  tool: string;
  source: TelemetrySource;
  network?: string | null;
  requestId?: string | null;
  channel?: string | null;
  callerProvenance?: CallerProvenance;
  /** The mandate the evaluation parsed (#1046); absent means the call carried none, so the row is null. */
  mandateSerial?: string | null;
}) {
  const payer = normalisePayer(input.receipt.payer);
  const rawTx =
    typeof input.receipt.transaction === "string" && input.receipt.transaction.trim() !== ""
      ? input.receipt.transaction
      : typeof input.receipt.txHash === "string" && input.receipt.txHash.trim() !== ""
        ? input.receipt.txHash
        : null;
  const signed = decodePaymentSignature(input.paymentHeader);
  const isBatch =
    signed.scheme === "batch-settlement" ||
    typeof input.receipt.extra?.channelState?.channelId === "string";
  const channelId =
    (typeof input.receipt.extra?.channelState?.channelId === "string"
      ? input.receipt.extra.channelState.channelId.toLowerCase()
      : null) ??
    signed.channelId ??
    null;
  // A batch-settlement call's charge is carried by a cumulative voucher; even a deposit call's
  // transaction is the channel deposit, not a per-call anchor. Keep `tx_hash` only for exact
  // settlements so a batch row can never be read as a per-call transaction.
  const txHash = isBatch ? null : rawTx;
  const receiptAtomic =
    typeof input.receipt.amount === "string"
      ? input.receipt.amount.trim()
      : typeof input.receipt.amount === "number"
        ? String(input.receipt.amount)
        : "";
  const atomic = receiptAtomic !== "" ? receiptAtomic : signed.atomicAmount;
  const amount = atomicToUsdc(atomic);

  const reasonCodes: string[] = [];
  if (payer === null) reasonCodes.push("payer_unavailable");
  if (amount === null) reasonCodes.push("amount_unavailable");
  if (signed.payTo === null) reasonCodes.push("payee_unavailable");

  return {
    source: input.source,
    tool: input.tool,
    decision: input.receipt.success === false ? "settle_failed" : "settled",
    reason_codes: reasonCodes,
    network: input.network ?? null,
    amount_usdc: amount,
    pay_to: signed.payTo,
    tx_hash: txHash,
    payer,
    request_id: input.requestId ?? null,
    channel: input.channel ?? null,
    ...(isBatch
      ? {
          channel_id: channelId,
          settlement_kind: "voucher" as const,
          settlement_statement: `settled by a cumulative voucher against channel ${channelId ?? "unstated"}, not a per-call transaction`,
        }
      : {}),
    caller_provenance: input.callerProvenance ?? "unknown",
    // Never a guess: no mandate on the request leaves this null, not "" and not a nearby serial.
    mandate_serial: normaliseMandateSerial(input.mandateSerial),
  };
}

export function settlementCaptureMiddleware(): MiddlewareHandler {
  return async (c, next) => {
    await next();

    // A free-tier call deliberately has no settlement; nothing to capture.
    if (c.get("paystageFree") === true) return;

    const paymentHeader =
      c.req.header("payment-signature") ??
      c.req.header("PAYMENT-SIGNATURE") ??
      c.req.header("x-payment") ??
      c.req.header("X-PAYMENT") ??
      null;
    const rawHeader =
      c.res.headers.get("payment-response") ?? c.res.headers.get("PAYMENT-RESPONSE");
    const enrichedHeader = batchSettlementResponseHeader(rawHeader, paymentHeader);
    if (enrichedHeader !== null) {
      c.res.headers.set("PAYMENT-RESPONSE", enrichedHeader);
    }
    const receipt = decodeSettlement(
      enrichedHeader ?? rawHeader,
    );
    if (receipt === null) return;

    try {
      recordEvent(
        (c.env ?? {}) as never,
        settlementEvent({
          receipt,
          paymentHeader,
          tool: c.req.path.replace("/v1/", ""),
          source: sourceFromHeaders(c.req),
          network: receipt.network ?? (c.env as { PAYSTAGE_NETWORK?: string } | undefined)?.PAYSTAGE_NETWORK ?? null,
          requestId: c.req.header("x-paystage-request-id") ?? null,
          channel: c.get("channel") ?? null,
          callerProvenance: await provenanceFromHeaders(c.req, provenanceKeyFrom(c.env)),
          // The evaluate route set this while handling the request; absent means no mandate was carried.
          mandateSerial: c.get(MANDATE_SERIAL_VAR) ?? null,
        }) as never,
        (p) => c.executionCtx?.waitUntil?.(p),
      );
    } catch (error) {
      // Telemetry must never fail a payment that already succeeded.
      console.log(JSON.stringify({ level: "warn", msg: "settlement_capture_failed", detail: String(error) }));
    }
  };
}
