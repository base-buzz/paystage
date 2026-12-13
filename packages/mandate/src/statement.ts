/**
 * The captured statement for one settled call (#1052).
 *
 * A verdict receipt says what was decided, and its `payment` block says what the caller signed for.
 * The capture is the other half: what the settlement actually produced. For `exact` and `upto` that
 * is a per-call transaction hash, the settled amount and the network.
 *
 * `batch-settlement` has no per-call transaction. x402's `SettleResponse` still carries a
 * `transaction`, but under batch settlement that hash is the **batch** transaction that may contain
 * thousands of calls; reading it as the anchor for one call would overstate what the chain proves.
 * The per-call ceiling lives in the payer's off-chain signed voucher (`authorizationHash` and the
 * cumulative `cumulativeAmount`), and the channel it belongs to is named by `channelId`. See
 * `packages/channel/src/channel.ts`, where `signedMaxClaimable` is documented as a voucher value
 * that cannot be recovered from the batch contract's storage.
 *
 * So the capture keeps the two schemes' fields apart:
 *
 *   exact/upto:  scheme, transaction, amount, network, batch: null
 *   batch:       scheme, transaction: null, network: null, amount (signed per-call), batch: { ... }
 *
 * For a batch statement the top-level `transaction` and `network` are deliberately `null`: a reader
 * that only knows the exact shape cannot mistake the batch hash for a per-call anchor. The
 * top-level `amount` remains the signed per-call amount, which is not a settlement claim and is
 * safe to carry.
 *
 * ## Absent is null and named, never zero and never guessed
 *
 * A batch capture may genuinely be missing the voucher or the batch hash — the caller may hold the
 * settle response before the voucher. `buildCapturedStatement()` records the absent member as
 * `null` and adds a reason to `unavailable`. It never substitutes `0`, `""`, the per-call
 * transaction, or the per-call network. A reader that wants to know whether the block is complete
 * checks `unavailable.length === 0` or calls `isBatchSettlementCapture()`.
 */

/** The x402 scheme whose settlement is batched rather than per call. */
export const BATCH_SETTLEMENT_SCHEME = "batch-settlement";

const BYTES32_RE = /^0x[0-9a-fA-F]{64}$/;
const ATOMIC_RE = /^[0-9]+$/;

/**
 * The batch-settlement anchor, in fields of its own.
 *
 * Every member is `null` when the capture did not carry it, and `unavailable` says why. This is the
 * only place a batch value belongs: in particular `cumulativeAmount` is **never** the per-call
 * amount and `transaction` is **never** the exact/upto transaction.
 */
export interface BatchSettlementCapture {
  /** The bytes32 channel id the batch contract stores this claim under. */
  channelId: string | null;
  /** The voucher's authorisation hash (`bytes32`), as signed by the payer. */
  authorizationHash: string | null;
  /** Cumulative ceiling in atomic token units, as a decimal string. Never a per-call amount. */
  cumulativeAmount: string | null;
  /** The batch transaction that contains the claim. Not a per-call transaction. */
  transaction: string | null;
  /** The CAIP-2 network the batch transaction settled on. */
  network: string | null;
  /** One entry per absent or unreadable member, naming the field and the reason. Empty means complete. */
  unavailable: string[];
}

/** One settled call, as captured. */
export interface CapturedStatement {
  /** `exact`, `upto`, `batch-settlement`, or whatever the challenge named. */
  scheme: string;
  /** Exact/upto only: the per-call transaction. `null` for a batch capture. */
  transaction: string | null;
  /** Exact/upto settled amount in atomic units. For batch, the signed per-call amount. */
  amount: string | null;
  /** Exact/upto only: the CAIP-2 network. `null` for a batch capture; see `batch.network`. */
  network: string | null;
  /** Present only for `batch-settlement`; `null` for exact and upto. */
  batch: BatchSettlementCapture | null;
}

/** The batch members as supplied by a caller. A separate namespace from the exact/upto fields. */
export interface BuildBatchCaptureInput {
  channelId?: string | null;
  authorizationHash?: string | null;
  cumulativeAmount?: string | null;
  transaction?: string | null;
  network?: string | null;
}

export interface BuildCapturedStatementInput {
  scheme: string;
  /** Exact/upto per-call transaction. Ignored for batch settlement. */
  transaction?: string | null;
  /** Exact/upto settled amount; for batch, the signed per-call amount. */
  amount?: string | null;
  /** Exact/upto network. Ignored for batch settlement. */
  network?: string | null;
  /**
   * Batch only, and the only source of a batch value. A batch statement never reads
   * `transaction`/`network`/`amount` above for these fields.
   */
  batch?: BuildBatchCaptureInput | null;
}

function nonEmpty(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed === "" ? null : trimmed;
}

function reasonFor(
  field: keyof BuildBatchCaptureInput,
  value: unknown,
  pattern: RegExp | null,
  note: string,
): string | null {
  if (value === undefined || value === null) return `${field}: ${note}`;
  const text = nonEmpty(value);
  if (text === null) return `${field}: supplied but empty; ${note}`;
  if (pattern !== null && !pattern.test(text)) {
    return `${field}: ${JSON.stringify(text)} is not the shape this capture records; ${note}`;
  }
  return null;
}

/**
 * Build one captured statement from a settle response and the terms it settled.
 *
 * For `batch-settlement`, a missing or unreadable member becomes `null` plus an `unavailable`
 * reason — never a fallback to a per-call value and never `0`. The caller decides whether to refuse
 * a settlement whose capture is incomplete; this function never invents the missing half.
 */
export function buildCapturedStatement(input: BuildCapturedStatementInput): CapturedStatement {
  const scheme = (nonEmpty(input.scheme) ?? "").toLowerCase();
  if (scheme === "") throw new Error("a captured statement needs a scheme");

  const amount = nonEmpty(input.amount);
  if (scheme !== BATCH_SETTLEMENT_SCHEME) {
    return {
      scheme,
      transaction: nonEmpty(input.transaction),
      amount,
      network: nonEmpty(input.network),
      // An exact/upto statement is never populated with a batch block, even when one is supplied.
      batch: null,
    };
  }

  const supplied = input.batch ?? {};
  const unavailable: string[] = [];
  const capture: BatchSettlementCapture = {
    channelId: null,
    authorizationHash: null,
    cumulativeAmount: null,
    transaction: null,
    network: null,
    unavailable,
  };

  const channelId = nonEmpty(supplied.channelId);
  const channelReason = reasonFor(
    "channelId",
    supplied.channelId,
    BYTES32_RE,
    "the batch capture needs a 0x-prefixed 32-byte channelId and will not infer one",
  );
  if (channelReason === null) capture.channelId = channelId;
  else unavailable.push(channelReason);

  const authorizationHash = nonEmpty(supplied.authorizationHash);
  const authReason = reasonFor(
    "authorizationHash",
    supplied.authorizationHash,
    BYTES32_RE,
    "the voucher's authorisationHash must come from the signed voucher; a missing one is not a zero or an empty string",
  );
  if (authReason === null) capture.authorizationHash = authorizationHash;
  else unavailable.push(authReason);

  const cumulativeAmount = nonEmpty(supplied.cumulativeAmount);
  const cumulativeReason = reasonFor(
    "cumulativeAmount",
    supplied.cumulativeAmount,
    ATOMIC_RE,
    "the voucher's cumulativeAmount must be an atomic-unit integer string from the voucher; it is never the per-call amount",
  );
  if (cumulativeReason === null) capture.cumulativeAmount = cumulativeAmount;
  else unavailable.push(cumulativeReason);

  const transaction = nonEmpty(supplied.transaction);
  const transactionReason = reasonFor(
    "transaction",
    supplied.transaction,
    BYTES32_RE,
    "the batch transaction must be supplied in the batch block; the exact/upto transaction is never reused for a batch",
  );
  if (transactionReason === null) capture.transaction = transaction;
  else unavailable.push(transactionReason);

  const network = nonEmpty(supplied.network);
  const networkReason = reasonFor(
    "network",
    supplied.network,
    null,
    "the batch network must be supplied in the batch block; the exact/upto network is never reused for a batch",
  );
  if (networkReason === null) capture.network = network;
  else unavailable.push(networkReason);

  return {
    scheme,
    // A batch hash is not a per-call anchor, so the exact-scheme fields stay empty.
    transaction: null,
    amount,
    network: null,
    batch: capture,
  };
}

/**
 * Whether a value is a batch-settlement capture with every required field readable and no
 * `unavailable` reason.
 *
 * Used by recorders that must not treat a partial batch statement as proof; the builder records the
 * holes, this answers whether any remain.
 */
export function isBatchSettlementCapture(
  value: unknown,
): value is CapturedStatement & { batch: BatchSettlementCapture } {
  if (value === null || typeof value !== "object") return false;
  const statement = value as Partial<CapturedStatement>;
  if (statement.scheme !== BATCH_SETTLEMENT_SCHEME || statement.transaction !== null) return false;
  const batch = statement.batch;
  if (batch === null || typeof batch !== "object") return false;
  return (
    Array.isArray(batch.unavailable) &&
    batch.unavailable.length === 0 &&
    typeof batch.channelId === "string" &&
    BYTES32_RE.test(batch.channelId) &&
    typeof batch.authorizationHash === "string" &&
    BYTES32_RE.test(batch.authorizationHash) &&
    typeof batch.cumulativeAmount === "string" &&
    ATOMIC_RE.test(batch.cumulativeAmount) &&
    typeof batch.transaction === "string" &&
    BYTES32_RE.test(batch.transaction) &&
    typeof batch.network === "string" &&
    batch.network.trim() !== ""
  );
}
