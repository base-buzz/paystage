/**
 * The captured statement for one settled call (#1052).
 *
 * A verdict receipt says what was decided, and its `payment` block says what the caller signed for.
 * The *capture* is the other half: what the settlement actually produced. For `exact` (and `upto`)
 * that is a per-call transaction hash and the settled amount.
 *
 * `batch-settlement` has no per-call transaction. x402's `SettleResponse` still carries a
 * `transaction`, but under batch settlement that hash is the **batch** transaction that may contain
 * thousands of calls; reading it as the anchor for one call would overstate what the chain proves.
 * The per-call ceiling lives in the payer's off-chain signed voucher (`authorizationHash` and the
 * cumulative `cumulativeAmount`), and the channel it belongs to is named by `channelId`.
 *
 * So the capture keeps the two schemes' fields apart:
 *
 *   exact/upto:   scheme, network, transaction, amount
 *   batch:        scheme, batch.{ channelId, voucher, transaction, network }
 *
 * For a batch statement the top-level `transaction` is deliberately `null`: a reader that only
 * knows the exact shape cannot mistake the batch hash for a per-call anchor. The top-level `amount`
 * remains the signed per-call amount, which is not a settlement claim and is safe to carry.
 */

/** The x402 scheme whose settlement is batched rather than per call. */
export const BATCH_SETTLEMENT_SCHEME = "batch-settlement";

const BYTES32_RE = /^0x[0-9a-fA-F]{64}$/;
const ATOMIC_RE = /^[0-9]+$/;

/** The voucher fields a batch capture publishes. Names come from the signed voucher, not the chain. */
export interface VoucherClaim {
  /** The voucher's authorisation hash (`bytes32`), as signed by the payer. */
  authorizationHash: string;
  /** Cumulative ceiling in atomic token units, as a decimal string. Never a per-call amount. */
  cumulativeAmount: string;
}

/** The batch-settlement anchor, in fields of its own. */
export interface BatchSettlementCapture {
  /** The bytes32 channel id the batch contract stores this claim under. */
  channelId: string;
  /** The off-chain signed voucher that carries the cumulative ceiling. */
  voucher: VoucherClaim;
  /** The batch transaction that contains the claim. Not a per-call transaction. */
  transaction: string;
  /** The CAIP-2 network the batch transaction settled on. */
  network: string;
}

/** One settled call, as captured. */
export interface CapturedStatement {
  /** `exact`, `upto`, `batch-settlement`, or whatever the challenge named. */
  scheme: string;
  /** Exact/upto only: the per-call transaction. `null` for a batch capture. */
  transaction: string | null;
  /** Exact/upto only: the settled amount in atomic units. For batch, the signed per-call amount. */
  amount: string | null;
  /** Exact/upto only: the CAIP-2 network. `null` for a batch capture; see `batch.network`. */
  network: string | null;
  /** Present only for `batch-settlement`. */
  batch: BatchSettlementCapture | null;
}

export interface BuildCapturedStatementInput {
  scheme: string;
  /** Exact/upto per-call transaction. Ignored for batch settlement. */
  transaction?: string | null;
  /** Exact/upto settled amount; for batch, the signed per-call amount. */
  amount?: string | null;
  /** Exact/upto network. Ignored for batch settlement. */
  network?: string | null;
  /** Batch only. */
  channelId?: string | null;
  /** Batch only. Both members are required for a usable capture. */
  voucher?: { authorizationHash?: string | null; cumulativeAmount?: string | null } | null;
  /** Batch only: the batch transaction hash. */
  batchTransaction?: string | null;
  /** Batch only: the CAIP-2 network. */
  batchNetwork?: string | null;
}

function nonEmpty(value: unknown): string | null {
  return typeof value === "string" && value.trim() !== "" ? value.trim() : null;
}

function requireMatch(value: string | null, pattern: RegExp, field: string): string {
  if (value === null || !pattern.test(value)) {
    throw new Error(`a batch-settlement capture needs ${field}`);
  }
  return value;
}

/**
 * Build one captured statement from a settle response and the terms it settled.
 *
 * A batch capture is **all four fields or an error**: a partial batch statement is not a weaker
 * proof, it is a record that invites a reader to treat a batch hash as per-call. Refusing is the
 * honest outcome, and the caller decides whether to record a capture-less settlement instead.
 */
export function buildCapturedStatement(input: BuildCapturedStatementInput): CapturedStatement {
  const scheme = nonEmpty(input.scheme)?.toLowerCase() ?? "";
  if (scheme === "") throw new Error("a captured statement needs a scheme");

  const amount = nonEmpty(input.amount);
  if (scheme !== BATCH_SETTLEMENT_SCHEME) {
    return {
      scheme,
      transaction: nonEmpty(input.transaction),
      amount,
      network: nonEmpty(input.network),
      batch: null,
    };
  }

  const channelId = requireMatch(nonEmpty(input.channelId), BYTES32_RE, "a bytes32 channelId");
  const authorizationHash = requireMatch(
    nonEmpty(input.voucher?.authorizationHash),
    BYTES32_RE,
    "the voucher authorizationHash",
  );
  const cumulativeAmount = requireMatch(
    nonEmpty(input.voucher?.cumulativeAmount),
    ATOMIC_RE,
    "the voucher cumulativeAmount in atomic units",
  );
  const transaction = requireMatch(
    nonEmpty(input.batchTransaction),
    BYTES32_RE,
    "the batch transaction",
  );
  const network = nonEmpty(input.batchNetwork);
  if (network === null) throw new Error("a batch-settlement capture needs the batch network");

  return {
    scheme,
    // The batch hash is not a per-call anchor, so the exact-scheme fields stay empty.
    transaction: null,
    amount,
    network: null,
    batch: {
      channelId,
      voucher: { authorizationHash, cumulativeAmount },
      transaction,
      network,
    },
  };
}

/**
 * Whether a value is a batch-settlement capture with every required field readable.
 *
 * Used by recorders that must not write a half batch statement; the builder throws, this answers.
 */
export function isBatchSettlementCapture(value: unknown): value is CapturedStatement & {
  batch: BatchSettlementCapture;
} {
  if (value === null || typeof value !== "object") return false;
  const statement = value as Partial<CapturedStatement>;
  if (statement.scheme !== BATCH_SETTLEMENT_SCHEME || statement.transaction !== null) return false;
  const batch = statement.batch as Partial<BatchSettlementCapture> | null | undefined;
  if (batch === null || batch === undefined) return false;
  const voucher = batch.voucher as Partial<VoucherClaim> | undefined;
  return (
    typeof batch.channelId === "string" &&
    BYTES32_RE.test(batch.channelId) &&
    typeof batch.transaction === "string" &&
    BYTES32_RE.test(batch.transaction) &&
    typeof batch.network === "string" &&
    batch.network.trim() !== "" &&
    typeof voucher?.authorizationHash === "string" &&
    BYTES32_RE.test(voucher.authorizationHash) &&
    typeof voucher.cumulativeAmount === "string" &&
    ATOMIC_RE.test(voucher.cumulativeAmount)
  );
}
