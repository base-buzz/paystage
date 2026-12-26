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
import { issueLifecycle, type LifecycleEvent, type ReceiptLike } from "@paystage/receipt-verify";
import { BUNDLE_STORE_VAR, type BundleStore } from "./bundle-store.js";
import { RECEIPT_KEY_ID } from "./receipt.js";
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
  /** #1052: batch-settlement fields proposed on SettleResponse (channel + voucher claim). */
  channelId?: string;
  authorizationHash?: string;
  cumulativeAmount?: string;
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
    authorizationHash?: string;
    cumulativeAmount?: string;
    batchTransaction?: string;
    claimTransaction?: string;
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
  /** #1052: EIP-712 voucher digest (`authorizationHash`) from the signed voucher, when present. */
  voucherAuthorizationHash: string | null;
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
    voucherAuthorizationHash: null,
    batchPayloadType: null,
  };
  if (!header) return empty;
  try {
    const json = typeof atob === "function"
      ? atob(header)
      : Buffer.from(header, "base64").toString("utf8");
    const parsed = JSON.parse(json) as {
      accepted?: { payTo?: unknown; amount?: unknown; scheme?: unknown };
      authorizationHash?: unknown;
      cumulativeAmount?: unknown;
      payload?: {
        type?: unknown;
        authorizationHash?: unknown;
        cumulativeAmount?: unknown;
        voucher?: {
          channelId?: unknown;
          maxClaimableAmount?: unknown;
          cumulativeAmount?: unknown;
          authorizationHash?: unknown;
        };
        channelConfig?: { receiver?: unknown };
      };
    };
    const accepted = parsed?.accepted ?? {};
    const payload = parsed?.payload ?? {};
    const voucher = payload?.voucher ?? {};
    const authorizationHashCandidate =
      typeof voucher.authorizationHash === "string"
        ? voucher.authorizationHash
        : typeof payload?.authorizationHash === "string"
          ? payload.authorizationHash
          : typeof parsed?.authorizationHash === "string"
            ? parsed.authorizationHash
            : null;
    const cumulativeCandidate =
      typeof voucher.maxClaimableAmount === "string"
        ? voucher.maxClaimableAmount
        : typeof voucher.cumulativeAmount === "string"
          ? voucher.cumulativeAmount
          : typeof payload?.cumulativeAmount === "string"
            ? payload.cumulativeAmount
            : typeof parsed?.cumulativeAmount === "string"
              ? parsed.cumulativeAmount
              : null;
    return {
      payTo: normalisePayer(accepted.payTo),
      atomicAmount: typeof accepted.amount === "string" ? accepted.amount : null,
      scheme: typeof accepted.scheme === "string" ? accepted.scheme : null,
      channelId:
        typeof voucher.channelId === "string" && /^0x[0-9a-fA-F]{64}$/.test(voucher.channelId)
          ? voucher.channelId.toLowerCase()
          : null,
      voucherCumulativeAmount: cumulativeCandidate,
      voucherAuthorizationHash:
        authorizationHashCandidate !== null && /^0x[0-9a-fA-F]{64}$/.test(authorizationHashCandidate)
          ? authorizationHashCandidate.toLowerCase()
          : null,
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

/**
 * The atomic amount the facilitator says settled, or null when it did not say.
 *
 * #1026: under `upto` this is the only number that says what was charged; the receipt's amount is
 * the signed maximum. A missing amount is null — never the receipt's ceiling.
 */
export function settledAtomic(receipt: SettlementReceipt): string | null {
  const raw = receipt.amount;
  const text = typeof raw === "string" ? raw.trim() : typeof raw === "number" ? String(raw) : null;
  if (text === null || !/^\d+$/.test(text)) return null;
  if (BigInt(text) <= 0n) return null;
  return text;
}

/** The settlement transaction hash, or null when the facilitator named none. */
export function settlementTxHash(receipt: SettlementReceipt): string | null {
  if (typeof receipt.transaction === "string" && receipt.transaction.trim() !== "") {
    return receipt.transaction.trim();
  }
  if (typeof receipt.txHash === "string" && receipt.txHash.trim() !== "") return receipt.txHash.trim();
  return null;
}

export interface CapturedStatementInput {
  /** The receipt the evaluation issued, exactly as served. */
  receipt: ReceiptLike;
  /** The decoded `PAYMENT-RESPONSE` that follows settlement. */
  settlement: SettlementReceipt;
  signingKeyPkcs8B64?: string;
  /** The same key id the receipt carries, so `verifyChain` can select the published key. */
  kid?: string;
  at?: string | Date;
  now?: Date;
  /** Test seam, as `issueLifecycle` accepts. */
  privateKey?: CryptoKey;
  /** The signed payment header, so a batch capture can read the voucher channel/hash/ceiling. */
  paymentHeader?: string | null;
}

function nonEmptyString(value: unknown): string | null {
  return typeof value === "string" && value.trim() !== "" ? value.trim() : null;
}

function bytes32OrNull(value: unknown): string | null {
  const text = nonEmptyString(value);
  return text !== null && /^0x[0-9a-fA-F]{64}$/.test(text) ? text.toLowerCase() : null;
}

function atomicOrNull(value: unknown): string | null {
  const text = nonEmptyString(value);
  return text !== null && /^[0-9]+$/.test(text) ? text : null;
}

/**
 * The batch-settlement anchor from the settle response and the signed voucher (#1052).
 *
 * Returns null rather than inventing any member: no channel, no voucher digest/claim, no batch
 * transaction or no network means the capture cannot carry a batch block honestly.
 */
function batchCaptureFrom(
  settlement: SettlementReceipt,
  receipt: ReceiptLike,
  signed: DecodedPaymentHeader,
): { channelId: string; voucher: { authorizationHash: string; cumulativeAmount: string }; transaction: string; network: string } | null {
  const extra = settlement.extra ?? {};
  const payment = receipt.payment;
  const channelId =
    bytes32OrNull(extra.channelState?.channelId) ??
    bytes32OrNull(extra.channelId) ??
    bytes32OrNull(settlement.channelId) ??
    bytes32OrNull(signed.channelId);
  const authorizationHash =
    bytes32OrNull(signed.voucherAuthorizationHash) ??
    bytes32OrNull(settlement.authorizationHash) ??
    bytes32OrNull(extra.authorizationHash);
  const cumulativeAmount =
    atomicOrNull(signed.voucherCumulativeAmount) ??
    atomicOrNull(settlement.cumulativeAmount) ??
    atomicOrNull(extra.cumulativeAmount) ??
    atomicOrNull(extra.channelState?.chargedCumulativeAmount);
  const transaction =
    bytes32OrNull(settlement.transaction) ??
    bytes32OrNull(settlement.txHash) ??
    bytes32OrNull(extra.batchTransaction) ??
    bytes32OrNull(extra.claimTransaction);
  const network =
    nonEmptyString(settlement.network) ??
    nonEmptyString(payment?.network) ??
    nonEmptyString(extra.network);
  if (
    channelId === null ||
    authorizationHash === null ||
    cumulativeAmount === null ||
    transaction === null ||
    network === null
  ) {
    return null;
  }
  return {
    channelId,
    voucher: { authorizationHash, cumulativeAmount },
    transaction,
    network,
  };
}

/**
 * Sign the `captured` lifecycle statement for a settled payment (#1026, batch fields #1052).
 *
 * The statement names the receipt digest (inside `issueLifecycle`), the **settled** atomic amount
 * and the transaction hash. For `batch-settlement` the channel id, the signed voucher's
 * `authorizationHash`/`cumulativeAmount`, the batch transaction and network go in a separate
 * `batch` block, and the exact-scheme `tx` is left absent. It returns null rather than inventing
 * any of those: a statement that guessed a tx or fell back to the receipt's ceiling would be worse
 * than no statement.
 */
export async function buildCapturedStatement(
  input: CapturedStatementInput,
): Promise<LifecycleEvent | null> {
  if (input.signingKeyPkcs8B64 === undefined && input.privateKey === undefined) return null;
  if (input.settlement.success === false) return null;
  const signed = decodePaymentSignature(input.paymentHeader);
  const scheme = signed.scheme ?? input.receipt.payment?.scheme ?? null;
  const isBatch =
    scheme === "batch-settlement" ||
    input.receipt.payment?.scheme === "batch-settlement" ||
    typeof input.settlement.extra?.channelState?.channelId === "string" ||
    typeof input.settlement.extra?.channelId === "string";
  try {
    if (isBatch) {
      const batch = batchCaptureFrom(input.settlement, input.receipt, signed);
      if (batch === null) return null;
      const amount =
        atomicOrNull(input.settlement.extra?.chargedAmount) ??
        settledAtomic(input.settlement) ??
        atomicOrNull(input.receipt.payment?.amount);
      if (amount === null || BigInt(amount) <= 0n) return null;
      return await issueLifecycle(
        input.receipt,
        {
          state: "captured",
          amount,
          batch,
          ...(input.at === undefined ? {} : { at: input.at }),
        },
        {
          ...(input.signingKeyPkcs8B64 === undefined ? {} : { signingKeyPkcs8B64: input.signingKeyPkcs8B64 }),
          ...(input.privateKey === undefined ? {} : { privateKey: input.privateKey }),
          ...(input.kid === undefined ? {} : { kid: input.kid }),
          ...(input.now === undefined ? {} : { now: input.now }),
        },
      );
    }
    const amount = settledAtomic(input.settlement);
    const tx = settlementTxHash(input.settlement);
    if (amount === null || tx === null) return null;
    return await issueLifecycle(
      input.receipt,
      {
        state: "captured",
        amount,
        tx,
        ...(input.at === undefined ? {} : { at: input.at }),
      },
      {
        ...(input.signingKeyPkcs8B64 === undefined ? {} : { signingKeyPkcs8B64: input.signingKeyPkcs8B64 }),
        ...(input.privateKey === undefined ? {} : { privateKey: input.privateKey }),
        ...(input.kid === undefined ? {} : { kid: input.kid }),
        ...(input.now === undefined ? {} : { now: input.now }),
      },
    );
  } catch {
    return null;
  }
}

/** Names used by callers that think of this as "sign" or "issue" rather than "build". */
export const issueCapturedStatement = buildCapturedStatement;
export const signCapturedStatement = buildCapturedStatement;

/** The response body of an evaluation: the fields settlement capture reads back. */
interface EvaluationResponseBody {
  receipt?: unknown;
  bundle_id?: unknown;
}

function isReceipt(value: unknown): value is ReceiptLike {
  return value !== null && typeof value === "object" && !Array.isArray(value);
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

    /**
     * #1026: sign the settled half and attach it to the stored bundle, so `/runs/:id?format=receipt`
     * serves receipt + captured statement. The receipt is read back from the response the handler
     * just produced — it is the same signed object the caller got — and the statement names its
     * digest, the settled atomic amount and the tx hash.
     *
     * Everything here is best-effort after the payment already succeeded: a missing key, a response
     * with no receipt, or a storage failure leaves the receipt exactly as it was. The failure that
     * matters is inventing a settled amount, and that is refused by returning nothing.
     */
    try {
      const env = c.env as
        | { RECEIPT_SIGNING_KEY_PKCS8?: string; RECEIPT_SIGNING_KEY_ID?: string }
        | undefined;
      if (env?.RECEIPT_SIGNING_KEY_PKCS8 === undefined) return;
      const body = (await c.res.clone().json()) as EvaluationResponseBody;
      if (!isReceipt(body.receipt)) return;
      const captured = await buildCapturedStatement({
        receipt: body.receipt,
        settlement: receipt,
        signingKeyPkcs8B64: env.RECEIPT_SIGNING_KEY_PKCS8,
        kid: env.RECEIPT_SIGNING_KEY_ID ?? RECEIPT_KEY_ID,
        paymentHeader,
      });
      if (captured === null) return;
      const bundleId = typeof body.bundle_id === "string" ? body.bundle_id : null;
      if (bundleId === null) return;
      const store = (c as unknown as { get(key: string): BundleStore | undefined }).get(BUNDLE_STORE_VAR);
      if (store === undefined) return;
      const row = await store.get(bundleId);
      if (row === null) return;
      await store.put({ ...row, lifecycle: JSON.stringify([captured]) });
    } catch (error) {
      console.log(
        JSON.stringify({
          level: "warn",
          msg: "settlement_lifecycle_capture_failed",
          detail: error instanceof Error ? error.message : String(error),
        }),
      );
    }
  };
}
