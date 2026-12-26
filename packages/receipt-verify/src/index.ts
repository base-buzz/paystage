/**
 * `@paystage/receipt-verify` — check a PayStage receipt with the receipt and
 * a fetch, without installing the MCP server.
 *
 * The public surface is deliberately the same vocabulary as `@paystage/mcp`'s
 * verifier so a caller can swap one for the other without translating statuses.
 */
export {
  DEFAULT_KEY_URL,
  JWK_ALG,
  RECEIPT_ALG,
  canonicalize,
  normalizePaymentDigest,
  receiptPayload,
  verifyReceipt,
} from "./verify.js";
export type { JwkLike, KeySource, ReceiptLike, VerifyOptions, VerifyVerdict } from "./verify.js";

/**
 * Portable receipt artifact v1 (`receipt.v1.json`): the self-contained hand-off document with an
 * embedded public JWK and a verify command that needs no PayStage code. Schema: `RECEIPT-V1.md`.
 */
export {
  RECEIPT_ARTIFACT_FILENAME,
  RECEIPT_ARTIFACT_SCHEMA,
  RECEIPT_ARTIFACT_VERSION,
  STANDALONE_VERIFY_SCRIPT,
  emitReceiptArtifact,
  renderReceiptArtifactMarkdown,
} from "./artifact.js";
export type {
  EmitReceiptArtifactOptions,
  ReceiptArtifact,
  ReceiptArtifactSettlement,
  ReceiptArtifactVerdict,
  ReceiptArtifactVerifier,
} from "./artifact.js";

/**
 * Receipt lifecycle (#413). Separate signed statements in the same receipt envelope; `verifyReceipt()`
 * above is unchanged and `verifyChain()` calls it for every link.
 */
export {
  BATCH_VOUCHER_CHECK_NOT_IMPLEMENTED,
  LIFECYCLE_KIND,
  LIFECYCLE_KEY_ID,
  LIFECYCLE_STATES,
  issueLifecycle,
  receiptDigest,
  refund,
  settledAmount,
  verifyBatchSettlement,
  verifyChain,
  verifyLifecycleEvent,
} from "./lifecycle.js";
export type {
  BatchChannelReadLike,
  BatchSettlementFailureStatus,
  BatchSettlementVerification,
  ChainFailureStatus,
  ChainPayment,
  ChainVerification,
  IssueLifecycleInput,
  IssueLifecycleOptions,
  LifecycleBatchCapture,
  LifecycleEvent,
  LifecycleEventBody,
  LifecycleEventStatus,
  LifecycleEventVerification,
  LifecycleKeyOptions,
  LifecycleState,
  RefundInput,
  VerifyChainOptions,
} from "./lifecycle.js";

/**
 * The x402 refund convention (#1163): a seller-published signed promise of what a buyer may ask for
 * after payment. A convention, not custody — nothing is held and a verified signature is not backing.
 */
export {
  REFUND_PROMISE_VERSION,
  REFUND_PROMISE_KIND,
  REFUND_PROMISE_PATH,
  REFUND_PROMISE_KEYS_PATH,
  issueRefundPromise,
  validateRefundPromise,
  verifyRefundPromise,
} from "./refund-promise.js";
export type {
  IssueRefundPromiseOptions,
  RefundPromise,
  RefundPromiseBasis,
  RefundPromiseBody,
  RefundPromiseDaysType,
  RefundPromiseFailureStatus,
  RefundPromiseFeeBearer,
  RefundPromiseKeyOptions,
  RefundPromiseObligations,
  RefundPromiseProof,
  RefundPromiseRemedy,
  RefundPromiseRemedyType,
  RefundPromiseTerms,
  RefundPromiseVerification,
  RefundPromiseWindowFrom,
  VerifyRefundPromiseOptions,
} from "./refund-promise.js";
