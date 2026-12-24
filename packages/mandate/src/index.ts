/**
 * `@paystage/mandate` — a signed, scoped, revocable authority a seller can verify before serving.
 *
 * The envelope reuses the receipt signing scheme rather than defining a second one. See
 * `docs/specs/mandate.md` for the seller-facing explanation.
 */

export {
  MANDATE_ALG,
  MANDATE_KEY_ID,
  MANDATE_SERIAL_PREFIX,
  MANDATE_VERSION,
} from "./types.js";
export type {
  Mandate,
  MandatePayload,
  MandateScope,
  Revocation,
  RevocationPayload,
} from "./types.js";

export {
  generateSerial,
  issue,
  mandateDigest,
  mandatePayload,
  revocationPayload,
  revoke,
  verify,
} from "./envelope.js";
export type {
  IssueInput,
  IssueOptions,
  MandateVerification,
  MandateVerifyStatus,
  RevokeOptions,
  VerifyOptions,
} from "./envelope.js";

export { NETWORK_ID, NETWORK_LABELS, networkLabel, networkLine } from "./networks.js";
/**
 * The captured statement for one settled call (#1052). A `batch-settlement` capture keeps its
 * channel id, voucher claim and batch transaction apart from the exact-scheme `transaction`/`amount`.
 */
export {
  BATCH_SETTLEMENT_SCHEME,
  buildCapturedStatement,
  isBatchSettlementCapture,
} from "./statement.js";
export type {
  BatchSettlementCapture,
  BuildCapturedStatementInput,
  CapturedStatement,
  VoucherClaim,
} from "./statement.js";

export { evaluateMandate, evaluateMandateGroup } from "./evaluate.js";
export type {
  EvaluateMandateGroupInput,
  EvaluateMandateInput,
  MandateEvaluation,
  MandatePayment,
  MandateRule,
  MandateSpend,
  MandateSpendEntry,
} from "./evaluate.js";
