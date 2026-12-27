export { evaluatePayment, buildReviewPacket } from "./evaluate.js";
export type {
  AcceptOption,
  PaymentResource,
  PaymentRequest,
  Decision,
  AcceptStatus,
  AcceptResult,
  EvaluateResult,
  ReviewPacket,
  ReviewPacketOptions,
  ExpectedClaim,
  StepUpRequirement,
  StepUpTrigger,
  PaymentHistory,
  CategoryAttestation,
  CategorySource,
  SecuritiesSettlementClaim,
  MandateEvaluationInput,
  RepeatCheck,
} from "./evaluate.js";
export {
  SELLER_MANIFEST_SCHEMA,
  SELLER_DECLARED,
  CategoryManifestError,
  normalizeResourceUrl,
  validateCategoryAttestation,
  parseSellerManifest,
  categoryFromDirectoryRecord,
  resolveCategoryAttestation,
  categoryProvenanceText,
  categoryLabel,
} from "./category.js";
export type { SellerManifest, SellerManifestRoute } from "./category.js";
export { DEFAULT_STEP_UP_ANSWERS } from "./evaluate.js";
// Challenge idempotency (#444): the canonical challenge digest, the salted repeat key, the
// injected bounded store, and the async entry point that uses them. `evaluatePayment` stays
// synchronous; a host that wants the repeat check calls `evaluateWithChallengeIdempotency`.
export {
  challengeDigest,
  deriveChallengeKey,
  createMemoryChallengeVerdictStore,
  evaluateWithChallengeIdempotency,
  DEFAULT_CHALLENGE_TTL_MS,
  DEFAULT_CHALLENGE_MAX_ENTRIES,
  REPEAT_REASON,
} from "./challenge-idempotency.js";
export type {
  ChallengeVerdictRecord,
  ChallengeVerdictStore,
  ChallengeIdempotencyOptions,
  MemoryChallengeVerdictStoreOptions,
} from "./challenge-idempotency.js";
// Payment-terms digest (#443): the signed binding between the gate's receipt and the payment the
// signer adapter is about to authorize. One implementation for both sides, so they cannot drift.
export {
  PAYMENT_DIGEST_DOMAIN,
  canonicalPaymentTerms,
  paymentTermsDigest,
} from "./payment-digest.js";
export type { PaymentTerms } from "./payment-digest.js";
// Payer first-seen (#409): the salted-key store and the age input the evaluator consumes. The
// persistence half is injected by the host; nothing here imports a database client.
export {
  derivePayerKey,
  normalisePayer,
  createPayerFirstSeenStore,
  resolvePayerAge,
} from "./payer-first-seen.js";
export type {
  PayerAgeInput,
  PayerFirstSeenLookup,
  PayerFirstSeenPersistence,
  PayerFirstSeenStore,
} from "./payer-first-seen.js";
export { normalizePaymentRequired } from "./normalize.js";
// The Solana requirement checks and the optional `@x402/svm` peer. A host that wants the
// peer's own tables calls `loadSvmPeer()` once at start-up; without it the built-in copies
// run and the evaluation transcript records the peer's absence.
export {
  loadSvmPeer,
  currentSvmPeer,
  setSvmPeer,
  resetSvmPeer,
  isSolanaNetwork,
  validateSolanaAccept,
  SUPPORTED_SVM_NETWORKS,
  SVM_MAINNET_CAIP2,
  SVM_DEVNET_CAIP2,
  SVM_TESTNET_CAIP2,
  SVM_WILDCARD,
} from "./solana.js";
export type { SvmValidationPeer, SolanaAssertion } from "./solana.js";
// The MCP server lives at `@paystage/preflight/mcp` and is not re-exported here.
//
// It used to be, which meant importing `evaluatePayment` loaded a module that imports
// @modelcontextprotocol/server — so every consumer paid for an MCP server they never called. The
// evaluator is a pure function; the transport is a separate concern and now a separate entry point.
export type {
  PaymentRequired,
  PaymentAccept,
  EvaluationResult,
  EvaluationDecision,
  AcceptEvaluation,
} from "./types.js";
export {
  isKnownDrainer,
  isZeroPayee,
  ZERO_PAYEE,
  isNonReceivable,
  DRAINER_ENTRIES,
  KNOWN_DRAINERS,
  NON_RECEIVABLE,
  SOURCES,
} from "./known-drainers.js";
export type { KnownDrainerCitation, KnownDrainerSource } from "./known-drainers.js";
export {
  SOLANA_NON_PAYEES,
  isSolanaNonPayee,
  solanaNonPayeeFor,
} from "./solana-non-payee.js";
export type { SolanaNonPayeeEntry, SolanaNonPayeeKind } from "./solana-non-payee.js";
export { SANCTIONED_ADDRESSES } from "./sanctioned-addresses.js";
export {
  SANCTIONED_ADDRESS_INDEX,
  SANCTIONED_ADDRESS_INDEX_META,
} from "./sanctioned-address-index.js";
export type {
  SanctionedAddressEntry,
  SanctionedAddressIndexMeta,
  SanctionedAddressLicence,
  SanctionedAddressList,
  SanctionedAddressListMeta,
  SanctionedAddressNotice,
  SanctionedAddressPrefixHistory,
} from "./sanctioned-address-index.js";
export {
  matchSanctionedAddress,
  normaliseListedAddress,
  sanctionedAddressAsOf,
  sanctionedAddressNoticeCoverage,
  screenSanctionedAddress,
} from "./sanctioned-address-lookup.js";
export type {
  SanctionedAddressScreen,
  SanctionedAddressScreenState,
} from "./sanctioned-address-lookup.js";
export {
  SANCTIONED_ADDRESS_NOTICE_COVERAGE,
  SANCTIONED_ADDRESS_NOTICE_COVERAGE_META,
} from "./sanctioned-address-notice-coverage.js";
export type {
  SanctionedAddressListedFromNotice,
  SanctionedAddressListedFromSource,
  SanctionedAddressNoticeCorpus,
  SanctionedAddressNoticeCoverageMeta,
  SanctionedAddressNoticeCoverageRecord,
} from "./sanctioned-address-notice-coverage.js";
export { REGULATED_INSTRUMENTS, regulatedInstrumentFor } from "./regulated-instruments.js";
export type { RegulatedInstrument } from "./regulated-instruments.js";
// The verified host → payee registry, generated from `registry/services.json`. Exported because a
// surface that names a business counterparty must reuse a recorded mapping rather than invent a name
// (#725, the period statement).
export { VERIFIED_PAYEES, verifiedPayeeFor } from "./verified-payees.js";
export type { VerifiedPayee } from "./verified-payees.js";
export {
  buildEvidenceBundle,
  canonicalize as canonicalizeEvidence,
  sha256Hex as evidenceSha256Hex,
  verdictDependsOnProcessState,
  EVIDENCE_ARTEFACTS,
  EVIDENCE_PROOF_SCHEMA,
  EVIDENCE_SCHEMA,
} from "./evidence.js";
export type {
  EvidenceBundle,
  EvidenceBundleInputs,
  EvidenceBundleOptions,
} from "./evidence.js";
export { verifyBundle, describeVerification } from "./verify-bundle.js";
export type {
  BundleVerification,
  EvidenceProof,
  EvidenceProofVerdict,
  VerificationStatus,
} from "./verify-bundle.js";
export type { EvaluationStep, EvaluationStepOutcome } from "./evaluate.js";
// Over-cap warning (#1854): a request body field above the seller's documented cap is a buyer
// caution before signing. The cap never clamps the 402; settlement equals the quote in the exact
// scheme. The dated table is exported so the guard and the market price-band copy share one source.
export {
  DOCUMENTED_CAPS,
  OVER_CAP_SOURCE,
  OVER_CAP_SOURCE_DATE,
  OVER_CAP_REREAD_DATE,
  OVER_CAP_SETTLEMENT_SENTENCE,
  OVER_CAP_RULE_HEADLINE,
  documentedCapFor,
  formatQuotedUsd,
  parseRequestBody,
  overCapWarning,
  overCapWarnings,
  overCapRuleSentence,
} from "./over-cap.js";
export type { DocumentedCap, OverCapWarning, OverCapCheckInput } from "./over-cap.js";
